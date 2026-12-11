import { GitHubPRState } from "@repo/api/src/types/github";
import { InsightsScope } from "@repo/api/src/types/insights";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);

import { withDb } from "@repo/database";
import {
  flattenRawSql,
  ORG,
} from "@/__tests__/support/insights/service.test-db";
import {
  censusMergedPrVerification,
  countDistinctMergedPrsFrom,
  fetchMergedPrs,
  MERGED_PR_SCAN_CAP,
} from "./merged-pr-queries";

const USER = "user-1";
const TEAM = "team-1";
const CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const START = new Date("2026-05-01T00:00:00.000Z");
const END = new Date("2026-06-01T00:00:00.000Z");

type Recorded = { text: string; values: unknown[] };

function recordingDb(recorded: Recorded[], n = 0) {
  return {
    $queryRaw: (sql: unknown) => {
      recorded.push(flattenRawSql(sql));
      return Promise.resolve([{ n }]);
    },
    pullRequestDetail: {
      count: () =>
        Promise.reject(new Error("unexpected pullRequestDetail.count")),
      findMany: () =>
        Promise.reject(new Error("unexpected pullRequestDetail.findMany")),
    },
  };
}

function mockDb(recorded: Recorded[], n = 0): void {
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(recordingDb(recorded, n) as never))
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

const TENANT_SCOPE_ARM_RE = /\ba\.organization_id = ::uuid/;

describe("countDistinctPrs — one aggregate, no row scan (ISS-5624; the profile's PRs landed)", () => {
  it("issues a single statement per count and reports what the DB returned", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded, 7);

    await expect(countDistinctMergedPrsFrom(CTX, START)).resolves.toBe(7);

    expect(recorded).toHaveLength(1);
    expect(recorded[0].text).toContain("SELECT COUNT(*)::int AS n");
    expect(recorded[0].text).toContain("SELECT DISTINCT");
    expect(recorded[0].text).not.toContain("ORDER BY");
    expect(recorded[0].text).not.toContain("LIMIT");
  });

  it("mirrors projectedPrIdentity's precedence and its truthiness guard", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(CTX, START);

    const { text } = recorded[0];
    const tiers = ["'repo:'", "'repoId:'", "'gh:'", "'row:'"].map((tier) =>
      text.indexOf(tier)
    );
    expect(tiers.every((index) => index >= 0)).toBe(true);
    expect([...tiers].sort((a, b) => a - b)).toEqual(tiers);
    expect(text).toContain("LEFT JOIN github_installation_repositories");
    expect(text.indexOf("NULLIF(pr_repository.full_name, '')")).toBeLessThan(
      text.indexOf("NULLIF(p.repository_full_name, '')")
    );
    expect(text).toContain("lower(COALESCE(");
    expect(text).toContain("NULLIF(p.repository_full_name, '')");
    expect(text).toContain("NULLIF(pr_repository.full_name, '')");
    expect(text).toContain("NULLIF(p.github_id, '')");
    expect(text).toContain(")) || '#' || p.number::text");
    expect(text).toContain("p.repository_id::text || '#' || p.number::text");
  });
});

describe("fetchMergedPrs", () => {
  it("applies exact org merged-PR admission before capping the materialized scan", async () => {
    const admitted = mergedPrRow({ id: "admitted-pr", number: 1 });
    const recorded: Recorded[] = [];
    const queryRaw = vi.fn((sql: unknown) => {
      recorded.push(flattenRawSql(sql));
      return Promise.resolve([{ id: admitted.id }]);
    });
    const findMany = vi.fn((args: unknown) => {
      expect(args).toMatchObject({
        where: { id: { in: [admitted.id] } },
      });
      return Promise.resolve([admitted]);
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(
        cb({
          $queryRaw: queryRaw,
          pullRequestDetail: { findMany },
        } as never)
      )
    );

    await expect(fetchMergedPrs(CTX, START, END)).resolves.toEqual([admitted]);

    expect(queryRaw).toHaveBeenCalledOnce();
    expect(recorded[0].text).toContain("SELECT p.id");
    expect(recorded[0].text).toContain("FROM pull_request_detail p");
    expect(recorded[0].text).toContain("FROM artifact_links al");
    expect(recorded[0].text).toContain("ORDER BY p.merged_at DESC");
    expect(recorded[0].text).toContain("LIMIT ");
    expect(recorded[0].values).toContain(MERGED_PR_SCAN_CAP);
    expect(findMany).toHaveBeenCalledOnce();
  });

  it("skips hydration when the admitted scan is empty", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const findMany = vi.fn();
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(
        cb({
          $queryRaw: queryRaw,
          pullRequestDetail: { findMany },
        } as never)
      )
    );

    await expect(fetchMergedPrs(CTX, START, END)).resolves.toEqual([]);

    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("the Wrote-session scope (ISS-11589)", () => {
  it("restricts the PR population to a Branch a session wrote to", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(CTX, START);

    expect(recorded).toHaveLength(1);
    for (const statement of recorded) {
      expect(statement.text).toContain("SELECT b.has_wrote_session");
    }
  });
});

describe("the distinct-PR counts' tenant scope", () => {
  it("scopes org-wide reads to the organization", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(CTX, START);

    expect(recorded[0].text).toContain("a.organization_id = ");
    expect(recorded[0].values).toContain(ORG);
    expect(recorded[0].values).not.toContain(USER);
  });

  it("narrows the Me scope to the requesting user's artifacts", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(
      { ...CTX, scope: InsightsScope.Me },
      START
    );

    expect(recorded[0].text).toContain("a.created_by_id = ");
    expect(recorded[0].values).toContain(ORG);
    expect(recorded[0].values).toContain(USER);
  });

  it("narrows the Team scope to that team's members", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(
      { ...CTX, scope: InsightsScope.Team, teamId: TEAM },
      START
    );

    expect(recorded[0].text).toContain("FROM team_members tm");
    expect(recorded[0].values).toContain(TEAM);
    expect(recorded[0].text).toContain("a.organization_id");
    expect(recorded[0].values).toContain(ORG);
  });

  it("matches nothing for a Team scope with no team", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await countDistinctMergedPrsFrom(
      { ...CTX, scope: InsightsScope.Team },
      START
    );

    expect(recorded[0].text).toContain("false");
    expect(recorded[0].text).not.toMatch(TENANT_SCOPE_ARM_RE);
  });
});

function mergedPrRow(overrides: Partial<ReturnType<typeof baseMergedPrRow>>) {
  return { ...baseMergedPrRow(), ...overrides };
}

function baseMergedPrRow() {
  return {
    id: "pr-1",
    number: 1,
    githubId: "github-pr-1",
    mergedAt: new Date("2026-05-15T00:00:00.000Z"),
    prState: GitHubPRState.Merged,
    lastVerifiedAt: new Date("2026-05-15T01:00:00.000Z"),
    repositoryId: "repo-1",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    branchArtifactId: "branch-1",
    repository: {
      name: "closedloop-ai",
      fullName: "closedloop-ai/closedloop-ai",
    },
    branchArtifact: {
      id: "branch-1",
      createdAt: new Date("2026-05-14T00:00:00.000Z"),
      _count: { pullRequestDetails: 2 },
    },
    additions: 10,
    deletions: 2,
  };
}

const VERIFIED_CLAUSE_RE = /p\.last_verified_at IS NOT NULL/g;

describe("censusMergedPrVerification", () => {
  it("probes session linkage and verification separately, in one statement", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await censusMergedPrVerification(CTX, START, END);

    expect(recorded).toHaveLength(1);
    const text = recorded[0]?.text ?? "";
    expect(text.match(VERIFIED_CLAUSE_RE)).toHaveLength(1);
    expect(text).toContain('AS "hasSessionLinkedMergedPrs"');
    expect(text).toContain('AS "hasVerifiedMergedPrs"');
    expect(text).not.toContain("SELECT COUNT(*)::int AS n");
    expect(text).toContain("FROM artifact_links al");
    expect(text).toContain("p.merged_at >=");
  });

  it("reports both probes as the DB returned them", async () => {
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(
        cb({
          $queryRaw: () =>
            Promise.resolve([
              { hasSessionLinkedMergedPrs: true, hasVerifiedMergedPrs: false },
            ]),
        } as never)
      )
    );

    await expect(censusMergedPrVerification(CTX, START, END)).resolves.toEqual({
      hasSessionLinkedMergedPrs: true,
      hasVerifiedMergedPrs: false,
    });
  });

  it("reads an empty result as false on both sides rather than throwing", async () => {
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb({ $queryRaw: () => Promise.resolve([]) } as never))
    );

    await expect(censusMergedPrVerification(CTX, START, END)).resolves.toEqual({
      hasSessionLinkedMergedPrs: false,
      hasVerifiedMergedPrs: false,
    });
  });

  it("scopes the census to the requesting tenant", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await censusMergedPrVerification(CTX, START, END);

    expect(recorded[0]?.text).toMatch(TENANT_SCOPE_ARM_RE);
    expect(recorded[0]?.values).toContain(ORG);
  });

  it("narrows a Me-scope census to the requesting user", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await censusMergedPrVerification(
      { ...CTX, scope: InsightsScope.Me },
      START,
      END
    );

    expect(recorded[0]?.text).toContain("a.created_by_id");
    expect(recorded[0]?.values).toContain(USER);
  });

  it("windows the census on the range the merged reads take", async () => {
    const recorded: Recorded[] = [];
    mockDb(recorded);

    await censusMergedPrVerification(CTX, START, END);

    expect(recorded[0]?.text).toContain("p.merged_at >=");
    expect(recorded[0]?.values).toContain(START);
    expect(recorded[0]?.values).toContain(END);
  });
});
