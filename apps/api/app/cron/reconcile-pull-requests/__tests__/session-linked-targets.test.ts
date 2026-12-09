import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  RECONCILE_COVERAGE_GAP_BATCH,
  RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS,
} from "../constants";
import { DELIVERY_COVERAGE_LOC_FIELDS } from "../delivery-coverage-predicate";

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    ...actual,
    withDb: vi.fn(),
  };
});

import {
  selectCoverageGapPullRequestTargets,
  selectSessionLinkedPullRequestTargets,
} from "../session-linked-targets";

const PRD_IS_NULL_CONJUNCT_RE = /prd\.\w+ IS NULL/g;
const NOW = new Date("2026-08-26T12:00:00.000Z");
const DEFAULT_INPUT = {
  organizationId: "00000000-0000-0000-0000-000000000001",
  repositoryId: "11111111-1111-1111-1111-111111111111",
  repositoryFullName: "Acme/Widgets",
  now: NOW,
};

const mockWithDb = withDb as unknown as ReturnType<typeof vi.fn>;
const queryRaw = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  queryRaw.mockReset();
  queryRaw.mockResolvedValueOnce([]);
  queryRaw.mockResolvedValue([
    { id: "pr-detail-1", branchArtifactId: "branch-1", number: 17 },
  ]);
  mockWithDb.mockImplementation((fn: (client: unknown) => unknown) =>
    fn({ $queryRaw: queryRaw })
  );
});

describe("selectSessionLinkedPullRequestTargets", () => {
  it("enumerates PR rows through exact command-derived session PR metadata", async () => {
    const targets = await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery(1);

    expect(targets).toEqual([
      {
        pullRequestDetailId: "pr-detail-1",
        branchArtifactId: "branch-1",
        number: 17,
      },
    ]);
    expect(text).toContain("FROM pull_request_detail prd");
    expect(text).toContain("INNER JOIN artifacts branch");
    expect(text).toContain("INNER JOIN session_detail session");
    expect(text).toContain("AND EXISTS");
    expect(text).toContain("prd.repository_id =");
    expect(text).toContain("prd.repository_id IS NULL");
    expect(text).toContain("jsonb_array_elements");
    expect(values).toEqual(
      expect.arrayContaining([
        DEFAULT_INPUT.organizationId,
        DEFAULT_INPUT.repositoryId,
        "acme/widgets",
        ArtifactType.Branch,
        ArtifactType.Session,
        LinkType.RelatesTo,
        BranchParticipationKind.Wrote,
        GitHubFetchMechanism.DesktopSync,
        SessionArtifactLinkKind.SessionPr,
        SessionArtifactLinkKind.SessionPrSet,
        SessionArtifactLinkKind.SessionBranch,
        SessionArtifactLinkKind.SessionPrProse,
        25,
      ])
    );
  });

  it("scopes repo-less tier-2 rows by normalized full name", async () => {
    await selectSessionLinkedPullRequestTargets({
      ...DEFAULT_INPUT,
      repositoryId: null,
      repositoryFullName: " Acme/Widgets ",
    });
    const { text, values } = capturedQuery();

    expect(text).toContain("prd.repository_id IS NULL");
    expect(text).toContain("prd.repository_full_name =");
    expect(values).toContain("acme/widgets");
  });

  it("includes repo-less rows when tier 2 retains a historical repository id", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery();

    expect(text).toContain("prd.repository_id =");
    expect(text).toContain("OR (");
    expect(text).toContain("prd.repository_id IS NULL");
    expect(text).toContain("prd.repository_full_name =");
    expect(values).toEqual(
      expect.arrayContaining([DEFAULT_INPUT.repositoryId, "acme/widgets"])
    );
  });

  it("excludes prose-derived PR identities from the exact target predicate", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery();

    expect(text).toContain("link.metadata ? 'method'");
    expect(text).toContain("pr_ref.value ? 'method'");
    expect(values).toEqual(
      expect.arrayContaining([
        ArtifactRefMethod.PrMentionInProse,
        ArtifactRefMethod.BranchMentionInProse,
      ])
    );
  });

  it("bounds JSON PR-number comparisons before numeric casts", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery();

    expect(text).toContain("::bigint <=");
    expect(text).toContain("::bigint = prd.number");
    expect(text).not.toContain("::int = prd.number");
    expect(values).toContain(POSTGRES_INT4_MAX);
  });

  it("builds the attempt debounce with a factless desktop-stub exemption", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery();
    const staleBefore = new Date(
      NOW.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS
    );

    expect(text).toContain("prd.last_refresh_attempt_at <");
    expect(
      [...text.matchAll(PRD_IS_NULL_CONJUNCT_RE)].map((m) => m[0]).sort()
    ).toEqual([
      "prd.additions IS NULL",
      "prd.changed_files IS NULL",
      "prd.closed_at IS NULL",
      "prd.deletions IS NULL",
      "prd.last_refresh_attempt_at IS NULL",
      "prd.merged_at IS NULL",
      "prd.repository_id IS NULL",
      "prd.title IS NULL",
    ]);
    expect(text).toContain("prd.fetch_mechanism =");
    expect(values).toContainEqual(staleBefore);
    expect(values).toContain(GitHubFetchMechanism.DesktopSync);
  });

  it("admits desktop stubs on durable origin while the shorter stub window still keys on the last writer", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const stubBatch = capturedQuery();
    const ordinaryBatch = capturedQuery(1);

    expect(ordinaryBatch.text).toContain("prd.desktop_originated");
    expect(ordinaryBatch.text).toContain("prd.fetch_mechanism =");
    expect(ordinaryBatch.values).toContain(GitHubFetchMechanism.DesktopSync);
    expect(stubBatch.text).toContain("prd.fetch_mechanism =");
    expect(stubBatch.values).toContain(GitHubFetchMechanism.DesktopSync);
  });

  it("caps the stub batch and leaves the tail its reserved rows", async () => {
    queryRaw.mockReset();
    queryRaw.mockResolvedValueOnce(
      Array.from({ length: 12 }, (_, index) => ({
        id: `stub-${index}`,
        branchArtifactId: "branch-1",
        number: index,
      }))
    );
    queryRaw.mockResolvedValue([]);

    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(capturedQuery(0).values.at(-1)).toBe(12);
    expect(capturedQuery(1).values.at(-1)).toBe(13);
  });

  it("hands the ordinary arms whatever the stub cohort did not use", async () => {
    queryRaw.mockReset();
    queryRaw.mockResolvedValueOnce([
      { id: "stub-1", branchArtifactId: "branch-1", number: 1 },
    ]);
    queryRaw.mockResolvedValue([]);

    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);

    expect(capturedQuery(1).values.at(-1)).toBe(24);
  });

  it("draws the stub cohort against a predicate the ordinary arms exclude", async () => {
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    const stubQuery = capturedQuery(0).text.replaceAll(/\s+/g, " ");

    expect(stubQuery).toContain(
      "AND NOT ( prd.last_refresh_attempt_at IS NULL"
    );
    expect(capturedQuery(1).text).not.toContain("prd.title IS NULL");
  });

  it("runs one query and no stub draw when the attempt debounce is ignored", async () => {
    await selectSessionLinkedPullRequestTargets({
      ...DEFAULT_INPUT,
      ignoreAttemptDebounce: true,
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(capturedQuery(0).values.at(-1)).toBe(25);
  });

  it("scopes on-demand refresh to one exact branch PR without debounce filtering", async () => {
    await selectSessionLinkedPullRequestTargets({
      ...DEFAULT_INPUT,
      branchArtifactId: "22222222-2222-4222-8222-222222222222",
      pullRequestDetailId: "33333333-3333-4333-8333-333333333333",
      ignoreAttemptDebounce: true,
      limit: 1,
    });
    const { text, values } = capturedQuery();
    const normalizedSql = text.replaceAll(/\s+/g, " ");

    expect(normalizedSql).toContain(
      "AND prd.branch_artifact_id = $::uuid AND branch.id = $::uuid AND prd.id = $::uuid"
    );
    expect(text).not.toContain("prd.last_refresh_attempt_at <");
    expect(values).toEqual(
      expect.arrayContaining([
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
        1,
      ])
    );
  });
});

describe("selectCoverageGapPullRequestTargets", () => {
  beforeEach(() => {
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([
      { id: "pr-detail-9", branchArtifactId: "branch-9", number: 9 },
    ]);
  });

  it("selects only rows the delivery-coverage numerator does not count", async () => {
    const targets = await selectCoverageGapPullRequestTargets(DEFAULT_INPUT);
    const { text } = capturedQuery();
    const normalizedSql = text.replaceAll(/\s+/g, " ");

    expect(targets).toEqual([
      {
        pullRequestDetailId: "pr-detail-9",
        branchArtifactId: "branch-9",
        number: 9,
      },
    ]);
    expect(normalizedSql).toContain("NOT prd.is_current");
    for (const { column } of DELIVERY_COVERAGE_LOC_FIELDS) {
      expect(normalizedSql).toContain(`prd.${column} IS NULL`);
    }
    expect(normalizedSql).toContain(
      DELIVERY_COVERAGE_LOC_FIELDS.map(
        ({ column }) => `prd.${column} IS NULL`
      ).join(" OR ")
    );
  });

  it("requires command-derived session PR evidence", async () => {
    await selectCoverageGapPullRequestTargets(DEFAULT_INPUT);
    const { text } = capturedQuery();

    expect(text).toContain("INNER JOIN session_detail session");
    expect(text).toContain("FROM artifact_links link");
    expect(text).toContain("'linkKind' = $");
  });

  it("does NOT compose the desktop-origin arm the targeted selector uses", async () => {
    await selectCoverageGapPullRequestTargets(DEFAULT_INPUT);
    const gapSql = capturedQuery().text;

    expect(gapSql).not.toContain("prd.desktop_originated");

    queryRaw.mockReset();
    queryRaw.mockResolvedValue([]);
    await selectSessionLinkedPullRequestTargets(DEFAULT_INPUT);
    expect(capturedQuery().text).toContain("prd.desktop_originated");
  });

  it("debounces by the shared per-PR attempt clock", async () => {
    await selectCoverageGapPullRequestTargets(DEFAULT_INPUT);
    const { text, values } = capturedQuery();

    expect(text).toContain("prd.last_refresh_attempt_at IS NULL");
    expect(text).toContain("prd.last_refresh_attempt_at <");
    expect(values).toContainEqual(
      new Date(NOW.getTime() - RECONCILE_PULL_REQUEST_ATTEMPT_DEBOUNCE_MS)
    );
  });

  it("bounds the batch at its own constant and floors an invalid limit at 1", async () => {
    await selectCoverageGapPullRequestTargets(DEFAULT_INPUT);
    expect(capturedQuery(0).values.at(-1)).toBe(RECONCILE_COVERAGE_GAP_BATCH);

    await selectCoverageGapPullRequestTargets({ ...DEFAULT_INPUT, limit: 0 });
    expect(capturedQuery(1).values.at(-1)).toBe(1);
  });

  it("scopes a repo-less tier-2 row by normalized full name", async () => {
    await selectCoverageGapPullRequestTargets({
      ...DEFAULT_INPUT,
      repositoryId: null,
    });
    const { text, values } = capturedQuery();

    expect(text).toContain("prd.repository_id IS NULL");
    expect(values).toContain("acme/widgets");
  });
});

function capturedQuery(call = 0): { text: string; values: unknown[] } {
  const query = queryRaw.mock.calls[call]?.[0] as {
    strings?: readonly string[];
    values?: readonly unknown[];
    sql?: string;
    text?: string;
  };
  return {
    text: query.strings?.join("$") ?? query.sql ?? query.text ?? String(query),
    values: Array.from(query.values ?? []),
  };
}

const POSTGRES_INT4_MAX = 2_147_483_647;
