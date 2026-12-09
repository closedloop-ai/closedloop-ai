import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listByArtifactIds: vi.fn(),
  artifactLinkFindMany: vi.fn(),
  readBranchCanonicalStatuses: vi.fn(),
}));

vi.mock("@/app/artifacts/project-tree-service/enrichment-reads", () => ({
  readBranchCanonicalStatusesBestEffort: mocks.readBranchCanonicalStatuses,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

vi.mock("../../agent-sessions/service/logical-session-fold", () => ({
  readCanonicalSessionIdById: (_organizationId: string, ids: string[]) =>
    Promise.resolve(new Map(ids.map((id) => [id, id]))),
  readOrgSessionCopyCanonicalIds: () => Promise.resolve(new Map()),
}));

import { resolveDetailSessionTabs } from "../service/detail-session-tabs";

const ORGANIZATION_ID = "org-branch-attribution";

type SeededBranchRow = {
  row: {
    target: {
      id: string;
      slug: string | null;
      branch: {
        artifactId: string;
        branchName: string;
        repositoryFullName: string | null;
        baseBranch: string | null;
        lastActivityAt: Date | null;
        firstPushedAt: Date | null;
      };
    };
  };
};

function seededBranch(
  artifactId: string,
  branchName: string,
  firstPushedAt: Date | null
): SeededBranchRow {
  return {
    row: {
      target: {
        id: artifactId,
        slug: null,
        branch: {
          artifactId,
          branchName,
          repositoryFullName: "acme/web",
          baseBranch: null,
          lastActivityAt: null,
          firstPushedAt,
        },
      },
    },
  };
}

const SEEDED: SeededBranchRow[] = [
  seededBranch(
    "branch-pushed",
    "feat/pushed",
    new Date("2026-08-20T00:00:00.000Z")
  ),
  seededBranch("branch-pr", "feat/with-pr", null),
  seededBranch("branch-local", "feat/local-only", null),
];

const LINKED_SESSIONS: ReadonlyArray<readonly [string, string]> = [
  ["session-pushed", "branch-pushed"],
  ["session-local", "branch-local"],
  ["session-pr", "branch-pr"],
];

function attributionRow(sourceId: string, seeded: SeededBranchRow) {
  return {
    sourceId,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      branchName: seeded.row.target.branch.branchName,
    },
    target: {
      id: seeded.row.target.id,
      slug: seeded.row.target.slug,
      type: ArtifactType.Branch,
      branch: seeded.row.target.branch,
    },
  };
}

const NON_BRANCH_ROW = {
  sourceId: "session-pushed",
  metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
  target: {
    id: "doc-1",
    slug: "doc-1",
    type: ArtifactType.Document,
    branch: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockResolvedValue([]);
  mocks.readBranchCanonicalStatuses.mockResolvedValue(new Map());
  mocks.artifactLinkFindMany.mockResolvedValue([
    NON_BRANCH_ROW,
    ...LINKED_SESSIONS.flatMap(([sourceId, artifactId]) => {
      const seeded = SEEDED.find(
        (s) => s.row.target.branch.artifactId === artifactId
      );
      return seeded ? [attributionRow(sourceId, seeded)] : [];
    }),
  ]);
});

describe("detail branch attribution", () => {
  it("keeps branches without push evidence and drops non-Branch targets from the tab", async () => {
    const db = {
      artifactLink: { findMany: mocks.artifactLinkFindMany },
    } as unknown as Parameters<typeof resolveDetailSessionTabs>[0];

    const { branchesTab, usageSessions } = await resolveDetailSessionTabs(
      db,
      ORGANIZATION_ID,
      new Map([
        ["session-pushed", 2],
        ["session-local", 3],
      ])
    );

    expect(branchesTab.map((row) => row.branchName).sort()).toEqual([
      "feat/local-only",
      "feat/pushed",
      "feat/with-pr",
    ]);
    const bySession = new Map(
      usageSessions.map((row) => [row.sessionId, row.branchName])
    );
    expect(bySession.get("session-local")).toBe("feat/local-only");
    expect(
      mocks.artifactLinkFindMany.mock.calls[0]?.[0].where
    ).not.toHaveProperty("target");
  });
});

describe("ISS-14584 branches tab status", () => {
  it("serves each branch's canonical status, and Draft where the read omitted it", async () => {
    mocks.readBranchCanonicalStatuses.mockResolvedValue(
      new Map([
        ["branch-pr", BranchStatus.Open],
        ["branch-pushed", BranchStatus.Merged],
      ])
    );
    const db = {
      artifactLink: { findMany: mocks.artifactLinkFindMany },
    } as unknown as Parameters<typeof resolveDetailSessionTabs>[0];

    const { branchesTab } = await resolveDetailSessionTabs(
      db,
      ORGANIZATION_ID,
      new Map([["session-pushed", 1]])
    );

    expect(
      Object.fromEntries(branchesTab.map((row) => [row.branchName, row.status]))
    ).toEqual({
      "feat/local-only": BranchStatus.Draft,
      "feat/pushed": BranchStatus.Merged,
      "feat/with-pr": BranchStatus.Open,
    });
    const [organizationId, branchIds] =
      mocks.readBranchCanonicalStatuses.mock.calls[0] ?? [];
    expect(organizationId).toBe(ORGANIZATION_ID);
    expect([...(branchIds ?? [])].sort()).toEqual([
      "branch-local",
      "branch-pr",
      "branch-pushed",
    ]);
  });
});

const EXPECTED_ATTRIBUTION_READS = 1;

describe("ISS-9114 branch attribution read count", () => {
  it("resolves both attribution payloads from ONE artifactLink read", async () => {
    const db = {
      artifactLink: { findMany: mocks.artifactLinkFindMany },
    } as unknown as Parameters<typeof resolveDetailSessionTabs>[0];

    const { branchesTab, usageSessions } = await resolveDetailSessionTabs(
      db,
      ORGANIZATION_ID,
      new Map([["session-pushed", 1]])
    );

    expect(mocks.artifactLinkFindMany).toHaveBeenCalledTimes(
      EXPECTED_ATTRIBUTION_READS
    );
    expect(branchesTab.map((row) => row.branchName).sort()).toEqual([
      "feat/local-only",
      "feat/pushed",
      "feat/with-pr",
    ]);
    expect(usageSessions).toEqual([
      {
        sessionId: "session-pushed",
        branchName: "feat/pushed",
        invocationCount: 1,
      },
    ]);
  });
});
