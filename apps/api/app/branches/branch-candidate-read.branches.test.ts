import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { describe, expect, it, vi } from "vitest";
import {
  collectSqlValues,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { BranchCandidateActivity } from "./branch-candidate-activity-sql";
import {
  getBranchCandidatePage,
  getBranchCandidateSnapshots,
} from "./branch-candidate-read";

describe("getBranchCandidateSnapshots over requested ids", () => {
  it("returns no ids and skips the query for an explicitly empty requested-id set", async () => {
    const queryRaw = vi.fn();

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0 },
      []
    );

    expect(ids).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("orders requested candidates by canonical activity, most-recent first, tie-broken by repository/branch/id once activity is equal", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const pastOlderId = PAST_OLDER_ID;
    const pastNewerId = PAST_NEWER_ID;
    const futureId = FUTURE_DATED_ID;
    const tieOneId = TIE_ONE_ID;
    const tieTwoId = TIE_TWO_ID;
    const requestedIds = [
      pastOlderId,
      pastNewerId,
      futureId,
      tieOneId,
      tieTwoId,
    ];
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          pastOlderId,
          "acme/repo-a",
          "branch-a",
          new Date("2026-08-01T00:00:00.000Z"),
          0
        ),
        candidateRow(
          pastNewerId,
          "acme/repo-b",
          "branch-b",
          new Date("2026-08-10T00:00:00.000Z"),
          0
        ),
        candidateRow(
          futureId,
          "acme/repo-c",
          "branch-c",
          new Date("2026-08-25T00:00:00.000Z"),
          0
        ),
        candidateRow(tieOneId, "acme/tie-repo", "tie-branch", null, 0),
        candidateRow(tieTwoId, "acme/tie-repo", "tie-branch", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      requestedIds
    );

    expect(ids).toEqual([
      pastNewerId,
      pastOlderId,
      futureId,
      tieOneId,
      tieTwoId,
    ]);
  });

  it("ranks an in-window candidate ahead of a no-activity candidate regardless of requested order", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const noActivityId = NO_ACTIVITY_ID;
    const pastActivityId = PAST_ACTIVITY_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(noActivityId, "acme/repo-a", "branch-a", null, 0),
        candidateRow(
          pastActivityId,
          "acme/repo-b",
          "branch-b",
          new Date("2026-08-01T00:00:00.000Z"),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [noActivityId, pastActivityId]
    );

    expect(ids).toEqual([pastActivityId, noActivityId]);
  });

  it("keeps the right candidate's real recent activity instead of collapsing it to no-activity", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const recentId = RECENT_ACTIVITY_ID;
    const olderId = OLDER_ACTIVITY_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          recentId,
          "acme/repo-recent",
          "branch-recent",
          new Date("2026-08-15T00:00:00.000Z"),
          0
        ),
        candidateRow(
          olderId,
          "acme/repo-older",
          "branch-older",
          new Date("2026-08-01T00:00:00.000Z"),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [recentId, olderId]
    );

    expect(ids).toEqual([recentId, olderId]);
  });

  it("keeps a pre-epoch (negative-timestamp) candidate ranked ahead of a genuinely no-activity candidate", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const noActivityId = NO_ACTIVITY_VS_PRE_EPOCH_ID;
    const preEpochId = PRE_EPOCH_ACTIVITY_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(noActivityId, "acme/repo-x", "branch-x", null, 0),
        candidateRow(
          preEpochId,
          "acme/repo-y",
          "branch-y",
          new Date(-100_000),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [noActivityId, preEpochId]
    );

    expect(ids).toEqual([preEpochId, noActivityId]);
  });

  it("treats a future-dated candidate as no-activity even when it lands on the comparator's left side", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const pastId = LEFT_PAST_ID;
    const futureId = LEFT_FUTURE_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          pastId,
          "acme/repo-past",
          "branch-past",
          new Date("2026-08-01T00:00:00.000Z"),
          0
        ),
        candidateRow(
          futureId,
          "acme/repo-future",
          "branch-future",
          new Date("2026-08-25T00:00:00.000Z"),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [pastId, futureId]
    );

    expect(ids).toEqual([pastId, futureId]);
  });

  it("ranks a left candidate whose activity occurs exactly at evaluationNow ahead of no-activity", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const noActivityId = RIGHT_NO_ACTIVITY_D_ID;
    const exactlyNowId = LEFT_EXACTLY_NOW_D_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(noActivityId, "aaa-repo-d", "branch-d0", null, 0),
        candidateRow(
          exactlyNowId,
          "zzz-repo-d",
          "branch-d1",
          new Date(evaluationNow.getTime()),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [noActivityId, exactlyNowId]
    );

    expect(ids).toEqual([exactlyNowId, noActivityId]);
  });

  it("ranks a right candidate whose activity occurs exactly at evaluationNow ahead of no-activity", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const exactlyNowId = RIGHT_EXACTLY_NOW_E_ID;
    const noActivityId = LEFT_NO_ACTIVITY_E_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          exactlyNowId,
          "zzz-repo-e",
          "branch-e0",
          new Date(evaluationNow.getTime()),
          0
        ),
        candidateRow(noActivityId, "aaa-repo-e", "branch-e1", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [exactlyNowId, noActivityId]
    );

    expect(ids).toEqual([exactlyNowId, noActivityId]);
  });

  it("orders by repository even when the branch name would sort the opposite way", async () => {
    const alphaId = REPO_DECISIVE_ALPHA_ID;
    const betaId = REPO_DECISIVE_BETA_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(alphaId, "repo-a", "branch-z", null, 0),
        candidateRow(betaId, "repo-b", "branch-a", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0 },
      [alphaId, betaId]
    );

    expect(ids).toEqual([alphaId, betaId]);
  });

  it("falls through to the branch tie-break when repositorySortKey is equal, requiring an actual comparison rather than a stable no-op", async () => {
    const gammaId = BRANCH_DECISIVE_GAMMA_ID;
    const deltaId = BRANCH_DECISIVE_DELTA_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(gammaId, "shared-repo", "branch-z2", null, 0),
        candidateRow(deltaId, "shared-repo", "branch-a2", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0 },
      [gammaId, deltaId]
    );

    expect(ids).toEqual([deltaId, gammaId]);
  });

  it("falls through to the id tie-break when repository and branch are both equal", async () => {
    const epsilonId = TIEBREAK_EPSILON_ID;
    const zetaId = TIEBREAK_ZETA_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(epsilonId, "tie-repo2", "tie-branch2", null, 0),
        candidateRow(zetaId, "tie-repo2", "tie-branch2", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0 },
      [epsilonId, zetaId]
    );

    expect(ids).toEqual([zetaId, epsilonId]);
  });

  it("treats a future-dated candidate as no-activity even when it lands on the comparator's right side", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const futureId = RIGHT_FUTURE_ID;
    const pastId = LEFT_PAST_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          futureId,
          "acme/repo-future-r",
          "branch-future-r",
          new Date("2026-08-25T00:00:00.000Z"),
          0
        ),
        candidateRow(
          pastId,
          "acme/repo-past-r",
          "branch-past-r",
          new Date("2026-08-01T00:00:00.000Z"),
          0
        ),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [futureId, pastId]
    );

    expect(ids).toEqual([pastId, futureId]);
  });

  it("keeps a pre-epoch (negative-timestamp) right candidate ranked ahead of a genuinely no-activity left candidate", async () => {
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const preEpochId = PRE_EPOCH_RIGHT_2_ID;
    const noActivityId = NO_ACTIVITY_LEFT_2_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(
          preEpochId,
          "acme/repo-y2",
          "branch-y2",
          new Date(-100_000),
          0
        ),
        candidateRow(noActivityId, "acme/repo-x2", "branch-x2", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      [preEpochId, noActivityId]
    );

    expect(ids).toEqual([preEpochId, noActivityId]);
  });

  it("uses the branch tie-break rather than skipping straight to id when repositorySortKey is equal", async () => {
    const muId = BRANCH_DECISIVE_MU_ID;
    const nuId = BRANCH_DECISIVE_NU_ID;
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        candidateRow(muId, "shared-repo3", "branch-z3", null, 0),
        candidateRow(nuId, "shared-repo3", "branch-a3", null, 0),
      ]);

    const ids = await requestedCandidateIds(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0 },
      [muId, nuId]
    );

    expect(ids).toEqual([nuId, muId]);
  });
});

describe("getAllBranchCandidateSnapshots", () => {
  it("carries the last full page's within-window activity forward as the next keyset cursor", async () => {
    const fullCorpusBatchSize = 5000;
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const lastRowOccurredAt = new Date("2026-08-17T00:00:00.000Z");
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(
        Array.from({ length: fullCorpusBatchSize }, (_, index) =>
          candidateRow(
            candidateId(index),
            "acme/repo",
            `branch-${index.toString().padStart(4, "0")}`,
            index === fullCorpusBatchSize - 1 ? lastRowOccurredAt : null,
            0
          )
        )
      )
      .mockResolvedValueOnce([]);

    await getBranchCandidateSnapshots(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      BranchCandidateActivity.Stored
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    const secondCallValues = collectSqlValues(queryRaw.mock.calls[1]?.[0]);
    expect(secondCallValues).toContainEqual(lastRowOccurredAt);
  });

  it("does not carry a future-dated last row forward as an in-window keyset cursor", async () => {
    const fullCorpusBatchSize = 5000;
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const futureRowOccurredAt = new Date("2026-08-25T00:00:00.000Z");
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(
        Array.from({ length: fullCorpusBatchSize }, (_, index) =>
          candidateRow(
            candidateId(index),
            "acme/repo",
            `branch-${index.toString().padStart(4, "0")}`,
            index === fullCorpusBatchSize - 1 ? futureRowOccurredAt : null,
            0
          )
        )
      )
      .mockResolvedValueOnce([]);

    await getBranchCandidateSnapshots(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      BranchCandidateActivity.Stored
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    const secondCallValues = collectSqlValues(queryRaw.mock.calls[1]?.[0]);
    expect(secondCallValues).not.toContainEqual(futureRowOccurredAt);
  });

  it("carries a last row whose activity occurs exactly at evaluationNow forward as an in-window keyset cursor", async () => {
    const fullCorpusBatchSize = 5000;
    const evaluationNow = new Date("2026-08-18T12:00:00.000Z");
    const exactlyNowOccurredAt = new Date(evaluationNow.getTime());
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce(
        Array.from({ length: fullCorpusBatchSize }, (_, index) =>
          candidateRow(
            candidateId(index),
            "acme/repo",
            `branch-${index.toString().padStart(4, "0")}`,
            index === fullCorpusBatchSize - 1 ? exactlyNowOccurredAt : null,
            0
          )
        )
      )
      .mockResolvedValueOnce([]);

    await getBranchCandidateSnapshots(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      { limit: 50, offset: 0, evaluationNow },
      BranchCandidateActivity.Stored
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
    const secondCallValues = collectSqlValues(queryRaw.mock.calls[1]?.[0]);
    expect(secondCallValues).toContainEqual(exactlyNowOccurredAt);
  });
});

describe("getBranchCandidatePage repository filters", () => {
  it("merges both the `repository` and `repo` filter keys into one IN-list, not just one of them", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);

    await getBranchCandidatePage(
      { $queryRaw: queryRaw },
      "11111111-1111-4111-8111-111111111111",
      {
        limit: 50,
        offset: 0,
        repository: ["acme/repo-one"],
        repo: ["acme/repo-two"],
      },
      50,
      0
    );

    const sql = renderSql(queryRaw.mock.calls[0]?.[0]);
    expect(sql).toContain("acme/repo-one");
    expect(sql).toContain("acme/repo-two");
  });
});

const PAST_OLDER_ID = "00000000-0000-4000-8000-900000000001";
const PAST_NEWER_ID = "00000000-0000-4000-8000-900000000002";
const FUTURE_DATED_ID = "00000000-0000-4000-8000-900000000003";
const TIE_ONE_ID = "00000000-0000-4000-8000-900000000004";
const TIE_TWO_ID = "00000000-0000-4000-8000-900000000005";
const NO_ACTIVITY_ID = "00000000-0000-4000-8000-900000000006";
const PAST_ACTIVITY_ID = "00000000-0000-4000-8000-900000000007";
const RECENT_ACTIVITY_ID = "00000000-0000-4000-8000-900000000008";
const OLDER_ACTIVITY_ID = "00000000-0000-4000-8000-900000000009";
const NO_ACTIVITY_VS_PRE_EPOCH_ID = "00000000-0000-4000-8000-900000000010";
const PRE_EPOCH_ACTIVITY_ID = "00000000-0000-4000-8000-900000000011";
const LEFT_PAST_ID = "00000000-0000-4000-8000-900000000012";
const LEFT_FUTURE_ID = "00000000-0000-4000-8000-900000000013";
const RIGHT_NO_ACTIVITY_D_ID = "00000000-0000-4000-8000-900000000014";
const LEFT_EXACTLY_NOW_D_ID = "00000000-0000-4000-8000-900000000015";
const RIGHT_EXACTLY_NOW_E_ID = "00000000-0000-4000-8000-900000000016";
const LEFT_NO_ACTIVITY_E_ID = "00000000-0000-4000-8000-900000000017";
const REPO_DECISIVE_ALPHA_ID = "00000000-0000-4000-8000-900000000018";
const REPO_DECISIVE_BETA_ID = "00000000-0000-4000-8000-900000000019";
const BRANCH_DECISIVE_GAMMA_ID = "00000000-0000-4000-8000-900000000020";
const BRANCH_DECISIVE_DELTA_ID = "00000000-0000-4000-8000-900000000021";
const TIEBREAK_ZETA_ID = "00000000-0000-4000-8000-900000000022";
const TIEBREAK_EPSILON_ID = "00000000-0000-4000-8000-900000000023";
const RIGHT_FUTURE_ID = "00000000-0000-4000-8000-900000000024";
const PRE_EPOCH_RIGHT_2_ID = "00000000-0000-4000-8000-900000000025";
const NO_ACTIVITY_LEFT_2_ID = "00000000-0000-4000-8000-900000000026";
const BRANCH_DECISIVE_MU_ID = "00000000-0000-4000-8000-900000000027";
const BRANCH_DECISIVE_NU_ID = "00000000-0000-4000-8000-900000000028";

function candidateRow(
  id: string,
  repositorySortKey: string,
  branchSortKey: string,
  occurredAt: Date | null,
  count: number,
  retainedUnavailableCount = 0
) {
  return {
    id,
    repositorySortKey,
    branchSortKey,
    lastActivityAt: occurredAt,
    atomVersion: occurredAt ? BranchActivityAtomVersion.V1 : null,
    atomSource: occurredAt ? BranchActivitySource.GitHead : null,
    atomSourceEventId: occurredAt ? `event-${id}` : null,
    atomOccurredAt: occurredAt,
    atomActivityKind: null,
    atomAttributionKind: occurredAt
      ? BranchActivityAttributionKind.Branch
      : null,
    atomPullRequestDetailId: null,
    atomCompleteness: occurredAt
      ? BranchActivityEvidenceCompleteness.Complete
      : null,
    atomCreatedAt: occurredAt,
    count: BigInt(count),
    retainedUnavailableCount: BigInt(retainedUnavailableCount),
  };
}

function candidateId(index: number): string {
  return `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`;
}

async function requestedCandidateIds(
  db: Parameters<typeof getBranchCandidateSnapshots>[0],
  organizationId: string,
  query: Parameters<typeof getBranchCandidateSnapshots>[2],
  requestedIds: readonly string[]
): Promise<string[]> {
  const candidates = await getBranchCandidateSnapshots(
    db,
    organizationId,
    query,
    BranchCandidateActivity.Live,
    requestedIds
  );
  return candidates.map((candidate) => candidate.id);
}
