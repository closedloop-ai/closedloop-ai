import { BranchSyncStatus } from "@repo/api/src/types/artifact";
import {
  BranchDataState,
  BranchParticipationKind,
  type BranchSession,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  BranchViewCheckKind,
  BranchViewChecksProviderState,
} from "@repo/api/src/types/branch-check-projection";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { BranchProjectionVersion } from "@repo/api/src/types/branch-projection";
import { GitHubPRState } from "@repo/api/src/types/github";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BranchRowInput,
  branchRow,
  CACHE_FILE_CHANGE_TOTALS,
  NOW,
  ORGANIZATION_ID,
  pullRequest,
} from "@/__tests__/support/branches/canonical-projection.test-fixtures";
import { membershipSessionRow } from "@/__tests__/support/branches/canonical-projection-membership.test-fixtures";
import { attachSessionEvenSplitCosts } from "../branch-cost-attribution";
import type { SelectedBranchPullRequestDetail } from "../branch-read-selects";
import { BRANCH_MEMBERSHIP_SESSION_LIMIT } from "./branch-membership-limit";
import {
  finalizeCanonicalCloudBranchDetail,
  projectCanonicalCloudBranchDetail,
  projectCanonicalCloudBranchRow,
  projectCloudBranchRefreshDetail,
} from "./canonical-projection";
import { emptyUsage, type SessionUsage } from "./session-usage-window";

type BranchDetailInput = Parameters<
  typeof projectCanonicalCloudBranchDetail
>[0];

describe("list and detail projections of the same branch", () => {
  it("select the same pull request, so status and PR identity cannot disagree between the two screens", () => {
    const row = branchRow({
      pullRequestDetails: [
        pullRequest({
          id: "stale",
          number: 41,
          prState: GitHubPRState.Merged,
          mergedAt: new Date("2026-08-01T00:00:00.000Z"),
          closedAt: new Date("2026-08-01T00:00:00.000Z"),
          lastVerifiedAt: new Date("2026-08-01T00:00:00.000Z"),
        }),
        pullRequest({ id: "live", number: 42, lastVerifiedAt: NOW }),
      ],
    });

    const listRow = projectCanonicalCloudBranchRow(row, ORGANIZATION_ID);
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(row),
      ORGANIZATION_ID
    );

    expect(listRow.prNumber).toBe(42);
    expect(listRow.status).toBe(BranchStatus.Open);
    expect(listRow.multiPrWarning).toBe(true);
    expect(
      listRow.canonicalProjection?.common.pullRequests.associatedCount
    ).toBe(2);
    expect(detail.prNumber).toBe(listRow.prNumber);
    expect(detail.status).toBe(listRow.status);
    expect(detail.prUrl).toBe(listRow.prUrl);
    expect(detail.multiPrWarning).toBe(true);
    expect(detail.associatedPullRequests?.items).toHaveLength(2);
  });

  it("keeps the branch ref head separate from the selected PR's historical head", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID
    );

    expect(detail.branchHeadSha).toBe("head-sha-current");
    expect(detail.headSha).toBeNull();
  });

  it("surfaces the branch's eligible activity atom as canonical Last-active", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID
    );

    expect(listRow.canonicalLastActiveAt?.value).toBe(NOW.toISOString());
    expect(listRow.lastActivityAt).toBe(NOW.toISOString());
  });

  it("falls back to the local artifact status and reports no PR when the branch has none linked", () => {
    const row = branchRow({
      status: GitHubPRState.Closed,
      pullRequestDetails: [],
    });

    const listRow = projectCanonicalCloudBranchRow(row, ORGANIZATION_ID);
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(row),
      ORGANIZATION_ID
    );

    expect(listRow.status).toBe(BranchStatus.Closed);
    expect(listRow.prNumber).toBeNull();
    expect(listRow.prState).toBeNull();
    expect(listRow.multiPrWarning).toBe(false);
    expect(listRow.canonicalProjection?.list.selectedPullRequest.id).toBeNull();
    expect(detail.status).toBe(listRow.status);
    expect(detail.selectedPullRequest).toBeNull();
    expect(detail.multiPrWarning).toBe(false);
    expect(detail.linkedPrNumbers).toEqual([]);
  });
});

describe("the detail's selected-PR checks (ISS-8241 Half A)", () => {
  it("withholds the branch's rollup that the list is still right to report", () => {
    const row = branchRow({});

    const listRow = projectCanonicalCloudBranchRow(row, ORGANIZATION_ID);
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(row),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({ headRefOid: SELECTED_PR_HEAD })
    );

    expect(listRow.checksStatus).toBe(ChecksStatus.Passing);
    expect(listRow.checksTotal).toBe(3);
    expect(detail.checksStatus).toBeNull();
    expect(detail.checksTotal).toBeNull();
    expect(detail.selectedPullRequestChecksProjection).toBeUndefined();
  });

  it("carries the same withheld answer into the canonical block, not just the compatibility copy", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({ headRefOid: SELECTED_PR_HEAD })
    );

    expect(
      detail.canonicalProjection?.list.selectedPullRequest.checksStatus
    ).toBeNull();
    expect(
      detail.canonicalProjection?.list.selectedPullRequest.checksTotal
    ).toBeNull();
  });

  it("counts the rollup from the rows measured at that pull request's own head", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({}), {
        checksDetailHeadSha: SELECTED_PR_HEAD,
        checksDetailProviderState: BranchViewChecksProviderState.Available,
        checksDetailUpdatedAt: NOW,
        statusChecks: [0, 1, 2].map((position) =>
          measuredRow(position, "success")
        ),
      }),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({ headRefOid: SELECTED_PR_HEAD })
    );

    expect(detail.checksStatus).toBe(ChecksStatus.Passing);
    expect(detail.checksTotal).toBe(3);
    expect(
      detail.canonicalProjection?.list.selectedPullRequest.checksStatus
    ).toBe(ChecksStatus.Passing);
    expect(detail.selectedPullRequestChecksProjection?.items).toHaveLength(3);
  });

  it("will not call the population passing while rows it counted are missing", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({}), {
        checksDetailHeadSha: SELECTED_PR_HEAD,
        checksDetailProviderState: BranchViewChecksProviderState.Available,
        checksDetailUpdatedAt: NOW,
        statusChecks: [measuredRow(0, "success")],
      }),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({ headRefOid: SELECTED_PR_HEAD })
    );

    expect(detail.checksStatus).toBe(ChecksStatus.Unknown);
    expect(
      detail.canonicalProjection?.list.selectedPullRequest.checksStatus
    ).toBe(ChecksStatus.Unknown);
    expect(detail.checksTotal).toBe(3);
    expect(detail.selectedPullRequestChecksProjection?.items).toHaveLength(1);
  });
});

function measuredRow(position: number, conclusion: string) {
  return {
    providerKey: `ci-${position}`,
    headSha: SELECTED_PR_HEAD,
    kind: BranchViewCheckKind.CheckRun,
    name: `ci-${position}`,
    status: "completed",
    conclusion,
    targetUrl: null,
    position,
  };
}

describe("a capped file cache on the canonical detail projection", () => {
  it("rejects a capped cache's short sum and falls back to the connected PR", () => {
    const row = branchRow({});
    row.branch.fileCacheCapped = true;

    const detail = projectCanonicalCloudBranchDetail(
      detailRow(row),
      ORGANIZATION_ID
    );

    expect(detail.canonicalProjection?.list.changes).toEqual({
      additions: 10,
      deletions: 2,
      filesChanged: 1,
    });
    expect(detail.analyticsAdditions).toBeNull();
    expect(detail.analyticsDeletions).toBeNull();
  });

  it("still trusts an uncapped cache, so the guard cannot be vacuous", () => {
    const row = branchRow({});
    row.branch.fileCacheCapped = false;

    const detail = projectCanonicalCloudBranchDetail(
      detailRow(row),
      ORGANIZATION_ID
    );

    expect(detail.canonicalProjection?.list.changes).toEqual({
      additions: 30,
      deletions: 4,
      filesChanged: 1,
    });
    expect(detail.analyticsAdditions).toBe(30);
    expect(detail.analyticsDeletions).toBe(4);
  });
});

describe("cost on the canonical list projection", () => {
  it("omits the attributed field entirely rather than serialising a 0.00 a caller would render", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID
    );

    expect(listRow.estimatedCostUsd).toBeNull();
    expect("attributedCostUsd" in listRow).toBe(false);
    expect(JSON.parse(JSON.stringify(listRow))).not.toHaveProperty(
      "attributedCostUsd"
    );
    expect(
      listRow.canonicalProjection?.list.cost.attributedUsd
    ).toBeUndefined();
  });

  it("carries a resolved attributed share through to the wire field", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID,
      undefined,
      usageOf([costedSession("s1", 12)], 12),
      undefined,
      4
    );

    expect(listRow.attributedCostUsd).toBe(4);
    expect(listRow.canonicalProjection?.list.cost.attributedUsd).toBe(4);
    expect(listRow.estimatedCostUsd).toBe(12);
  });

  it("keeps a priced zero raw cost distinct from unavailable cost", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID,
      undefined,
      usageOf([costedSession("s1", 0)], 0)
    );

    expect(listRow.estimatedCostUsd).toBe(0);
    expect(listRow.canonicalProjection?.list.cost.replicatedUsd).toBe(0);
  });
});

describe("projectCloudBranchRefreshDetail", () => {
  it("does not claim canonical V1 enrichment it has not loaded", () => {
    const row = detailRow(branchRow({}));

    const refresh = projectCloudBranchRefreshDetail(row, ORGANIZATION_ID);
    const enriched = projectCanonicalCloudBranchDetail(row, ORGANIZATION_ID);

    expect(refresh.canonicalProjection).toBeUndefined();
    expect(enriched.canonicalProjection?.version).toBe(
      BranchProjectionVersion.V1
    );
    expect(refresh.status).toBe(enriched.status);
    expect(refresh.branchName).toBe(enriched.branchName);
  });

  it("is left untouched by finalize rather than having a projection synthesised onto it", () => {
    const refresh = projectCloudBranchRefreshDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID
    );

    finalizeCanonicalCloudBranchDetail(refresh);

    expect(refresh.canonicalProjection).toBeUndefined();
  });
});

describe("finalizeCanonicalCloudBranchDetail", () => {
  it("drops reviewed-only sessions from membership so the detail's session count matches the list corpus", () => {
    const detail = detailWithSessions([
      costedSession("wrote-1", 12, BranchParticipationKind.Wrote),
      costedSession("reviewed-1", 90, BranchParticipationKind.Reviewed),
    ]);

    finalizeCanonicalCloudBranchDetail(detail);

    const membership = detail.canonicalProjection?.common.membership;
    expect(membership?.sessionIds).toEqual(["wrote-1"]);
    expect(membership?.qualifyingSessionCount).toBe(1);
    expect(membership?.sessions?.map((entry) => entry.artifactId)).toEqual([
      "wrote-1",
    ]);
  });

  it("excludes a reviewed session's spend from both canonical cost figures", () => {
    const detail = detailWithSessions([
      costedSession("wrote-1", 12, BranchParticipationKind.Wrote),
      costedSession("reviewed-1", 90, BranchParticipationKind.Reviewed),
    ]);
    attachSessionEvenSplitCosts(
      detail,
      new Map([
        ["wrote-1", 3],
        ["reviewed-1", 1],
      ])
    );

    finalizeCanonicalCloudBranchDetail(detail);

    const cost = detail.canonicalProjection?.list.cost;
    expect(cost?.replicatedUsd).toBe(12);
    expect(cost?.attributedUsd).toBe(4);
  });

  it("reports unpriced sessions as null cost, never as a priced zero", () => {
    const detail = detailWithSessions([
      costedSession("wrote-1", null, BranchParticipationKind.Wrote),
    ]);
    attachSessionEvenSplitCosts(detail, new Map([["wrote-1", 2]]));

    finalizeCanonicalCloudBranchDetail(detail);

    const cost = detail.canonicalProjection?.list.cost;
    expect(cost?.replicatedUsd).toBeNull();
    expect(cost?.attributedUsd).toBeNull();
    expect(cost?.attributedUsd).not.toBe(0);
  });

  it("keeps a branch's attributed cost known when one session is free and another is unpriced", () => {
    const detail = detailWithSessions([
      costedSession("free", 0, BranchParticipationKind.Wrote),
      costedSession("unpriced", null, BranchParticipationKind.Wrote),
    ]);
    attachSessionEvenSplitCosts(
      detail,
      new Map([
        ["free", 1],
        ["unpriced", 1],
      ])
    );

    finalizeCanonicalCloudBranchDetail(detail);

    expect(detail.canonicalProjection?.list.cost.attributedUsd).toBe(0);
    expect(detail.canonicalProjection?.list.cost.attributedUsd).not.toBeNull();
  });

  it("keeps a genuinely free session's replicated and attributed cost at a priced zero", () => {
    const detail = detailWithSessions([
      costedSession("wrote-1", 0, BranchParticipationKind.Wrote),
    ]);
    attachSessionEvenSplitCosts(detail, new Map([["wrote-1", 1]]));

    finalizeCanonicalCloudBranchDetail(detail);

    expect(detail.canonicalProjection?.list.cost.replicatedUsd).toBe(0);
    expect(detail.canonicalProjection?.list.cost.attributedUsd).toBe(0);
    expect(detail.estimatedCostUsd).toBe(0);
  });

  it("downgrades a branch whose only sessions are reviewed-only to NoSessions", () => {
    const detail = detailWithSessions([
      costedSession("reviewed-1", 5, BranchParticipationKind.Reviewed),
    ]);

    expect(detail.canonicalProjection?.list.dataState).toBe(
      BranchDataState.Ready
    );

    finalizeCanonicalCloudBranchDetail(detail);

    expect(detail.canonicalProjection?.list.dataState).toBe(
      BranchDataState.NoSessions
    );
  });

  it("does not overwrite AwaitingSync with NoSessions while the branch is still syncing", () => {
    const syncing = branchRow({});
    syncing.branch.syncStatus = BranchSyncStatus.Syncing;
    syncing.branch.lastSyncCompletedAt = null;
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(syncing),
      ORGANIZATION_ID,
      undefined,
      usageOf([])
    );

    expect(detail.canonicalProjection?.list.dataState).toBe(
      BranchDataState.AwaitingSync
    );

    finalizeCanonicalCloudBranchDetail(detail);

    expect(detail.canonicalProjection?.list.dataState).toBe(
      BranchDataState.AwaitingSync
    );
  });
});

describe("the selected PR's own base ref and author (ISS-8241)", () => {
  it("serves the pull request's own columns, not the branch's current base", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({
        baseRefName: "release/2026-08",
        authorLogin: "davetho",
      })
    );

    expect(detail.branchHeadSha).toBe("head-sha-current");
    expect(detail.selectedPullRequest?.baseRefName).toBe("release/2026-08");
    expect(detail.selectedPullRequest?.authorLogin).toBe("davetho");
  });

  it("keeps an unmeasured base ref and author null rather than filling them in", () => {
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID,
      undefined,
      undefined,
      undefined,
      undefined,
      selectedPullRequestDetail({ baseRefName: null, authorLogin: null })
    );

    expect(detail.baseBranch).toBe("main");
    expect(detail.selectedPullRequest?.baseRefName).toBeNull();
    expect(detail.selectedPullRequest?.authorLogin).toBeNull();
  });
});

function detailWithSessions(sessions: BranchSession[]) {
  return projectCanonicalCloudBranchDetail(
    detailRow(branchRow({})),
    ORGANIZATION_ID,
    undefined,
    usageOf(
      sessions,
      sessions.reduce(
        (total, entry) => total + (entry.estimatedCostUsd ?? 0),
        0
      )
    )
  );
}

function usageOf(
  sessions: BranchSession[],
  estimatedCostUsd = 0
): SessionUsage {
  return {
    ...emptyUsage(),
    sessionIds: sessions.map((entry) => entry.sessionId),
    sessions,
    estimatedCostUsd,
    hasPricedCost: sessions.some((entry) => entry.estimatedCostUsd !== null),
  };
}

function costedSession(
  sessionId: string,
  estimatedCostUsd: number | null,
  participation?: BranchParticipationKind
): BranchSession {
  return {
    sessionId,
    slug: sessionId,
    name: sessionId,
    harness: "claude",
    startedAt: "2026-08-09T00:00:00.000Z",
    endedAt: null,
    isPrimary: false,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd,
    ownerUserName: null,
    ...(participation ? { participation } : {}),
  };
}

function detailRow(
  row: BranchRowInput,
  checks: Partial<BranchDetailInput["branch"]> = {}
): BranchDetailInput {
  return {
    ...row,
    targetLinks: [],
    slug: null,
    updatedAt: NOW,
    dueDate: null,
    assignee: null,
    createdBy: null,
    project: null,
    branch: {
      ...row.branch,
      fileChangeTotals: CACHE_FILE_CHANGE_TOTALS,
      checksDetailTruncated: false,
      checksDetailProviderState: null,
      checksDetailUnavailableReason: null,
      checksDetailUpdatedAt: null,
      statusChecks: [],
      ...checks,
    },
  };
}

const SELECTED_PR_HEAD = "c".repeat(40);

function selectedPullRequestDetail(
  overrides: Partial<SelectedBranchPullRequestDetail>
): SelectedBranchPullRequestDetail {
  return {
    ...pullRequest({ id: "live", number: 42 }),
    body: null,
    mergeCommitSha: null,
    baseRefName: null,
    authorLogin: null,
    reviews: [],
    ...overrides,
  };
}

function membershipUsage(
  entries: readonly {
    id: string;
    ownerId?: string | null;
    profile?: { name: string; avatarUrl?: string };
    participation?: BranchParticipationKind;
    status?: string;
    awaitingInputSince?: Date | null;
    sessionEndedAt?: Date | null;
  }[]
): SessionUsage {
  const usage = emptyUsage();
  for (const entry of entries) {
    usage.sessionIds.push(entry.id);
    usage.sessions.push({
      ...membershipSessionRow(entry.id),
      ...(entry.participation ? { participation: entry.participation } : {}),
    });
    usage.sessionDisplayInputsById.set(entry.id, {
      status: entry.status ?? SESSION_STATUS.ACTIVE,
      awaitingInputSince: entry.awaitingInputSince ?? null,
      sessionEndedAt: entry.sessionEndedAt ?? null,
      lastActivityAt: new Date("2026-08-09T23:30:00.000Z"),
      sessionStartedAt: new Date("2026-08-09T00:00:00.000Z"),
      endsWithError: null,
    });
    if (entry.ownerId !== undefined) {
      usage.sessionOwnerById.set(entry.id, entry.ownerId);
    }
    if (entry.profile) {
      usage.sessionOwnerProfileById.set(entry.id, entry.profile);
    }
  }
  return usage;
}

describe("linked-session membership on the list row (ISS-8972)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("derives ids and entries from the same non-reviewed population the stored count counts", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({ branch: { sessionCount: 1 } }),
      ORGANIZATION_ID,
      undefined,
      membershipUsage([
        {
          id: "wrote-1",
          participation: BranchParticipationKind.Wrote,
        },
        {
          id: "reviewed-1",
          participation: BranchParticipationKind.Reviewed,
        },
      ])
    );
    const membership = listRow.canonicalProjection?.common.membership;

    expect(membership?.sessionIds).toEqual(["wrote-1"]);
    expect(membership?.qualifyingSessionCount).toBe(1);
    expect(membership?.sessions?.map((entry) => entry.artifactId)).toEqual([
      "wrote-1",
    ]);
    expect(listRow.sessionIds).toEqual(["wrote-1"]);
    expect(listRow.canonicalProjection?.list.dataState).toBe(
      BranchDataState.Ready
    );
  });

  it("ISS-10364: an awaiting-input session's chip now reads Active, not Waiting", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID,
      undefined,
      membershipUsage([
        {
          id: "session-waiting",
          awaitingInputSince: new Date("2026-08-09T12:00:00.000Z"),
        },
      ])
    );

    expect(
      listRow.canonicalProjection?.common.membership.sessions?.[0]
        ?.displayedStatus
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("caps the described entries per branch while the count stays exact", () => {
    const overLimit = BRANCH_MEMBERSHIP_SESSION_LIMIT + 7;
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({ branch: { sessionCount: overLimit } }),
      ORGANIZATION_ID,
      undefined,
      membershipUsage(
        Array.from({ length: overLimit }, (_unused, index) => ({
          id: `session-${index}`,
        }))
      )
    );
    const membership = listRow.canonicalProjection?.common.membership;

    expect(membership?.sessions).toHaveLength(BRANCH_MEMBERSHIP_SESSION_LIMIT);
    expect(membership?.sessionIds).toHaveLength(overLimit);
    expect(membership?.qualifyingSessionCount).toBe(overLimit);
  });

  it("caps after reviewed sessions so final detail members keep their evidence", () => {
    const usage = membershipUsage([
      ...Array.from(
        { length: BRANCH_MEMBERSHIP_SESSION_LIMIT },
        (_unused, index) => ({
          id: `reviewed-${index}`,
          participation: BranchParticipationKind.Reviewed,
        })
      ),
      {
        id: "qualifying-session",
        ownerId: "user-1",
        participation: BranchParticipationKind.Wrote,
        profile: { name: "Avery Example" },
        status: SESSION_STATUS.ACTIVE,
      },
    ]);
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID,
      undefined,
      usage
    );

    finalizeCanonicalCloudBranchDetail(detail);

    expect(detail.canonicalProjection?.common.membership.sessions).toEqual([
      expect.objectContaining({
        artifactId: "qualifying-session",
        displayedStatus: SESSION_STATUS.ACTIVE,
        lastInteractionAt: "2026-08-09T23:30:00.000Z",
        ownerName: "Avery Example",
        rawStatus: SESSION_STATUS.ACTIVE,
      }),
    ]);
  });

  it("keeps complete enriched detail membership when later enrichment reorders sessions", () => {
    const count = BRANCH_MEMBERSHIP_SESSION_LIMIT + 1;
    const expectedIds = Array.from(
      { length: count },
      (_unused, index) => `session-${index}`
    );
    const detail = projectCanonicalCloudBranchDetail(
      detailRow(branchRow({})),
      ORGANIZATION_ID,
      undefined,
      membershipUsage(expectedIds.map((id) => ({ id })))
    );

    expect(detail.canonicalProjection?.common.membership.sessions).toHaveLength(
      count
    );
    detail.sessions.reverse();
    finalizeCanonicalCloudBranchDetail(detail);

    const membership = detail.canonicalProjection?.common.membership;
    expect(membership?.sessionIds).toEqual(expectedIds);
    expect(membership?.qualifyingSessionCount).toBe(count);
    expect(membership?.sessions).toHaveLength(count);
    expect(
      membership?.sessions?.every(
        (entry) =>
          entry.displayedStatus === SESSION_STATUS.ACTIVE &&
          entry.rawStatus === SESSION_STATUS.ACTIVE
      )
    ).toBe(true);
  });

  it("keeps an unresolved owner distinct from a Session with no owner", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID,
      undefined,
      membershipUsage([
        { id: "session-unresolved", ownerId: "user-gone" },
        { id: "session-unowned", ownerId: null },
      ])
    );
    const [unresolved, unowned] =
      listRow.canonicalProjection?.common.membership.sessions ?? [];

    expect(unresolved?.ownerUnavailable).toBe(true);
    expect(unresolved?.ownerName).toBeUndefined();
    expect(unowned?.ownerUnavailable).toBeUndefined();
  });

  it("names the owner it did resolve", () => {
    const listRow = projectCanonicalCloudBranchRow(
      branchRow({}),
      ORGANIZATION_ID,
      undefined,
      membershipUsage([
        {
          id: "session-owned",
          ownerId: "user-1",
          profile: { name: "Avery Example", avatarUrl: "https://a.test/a.png" },
        },
      ])
    );
    const [owned] =
      listRow.canonicalProjection?.common.membership.sessions ?? [];

    expect(owned).toMatchObject({
      ownerName: "Avery Example",
      ownerAvatarUrl: "https://a.test/a.png",
    });
    expect(owned?.ownerUnavailable).toBeUndefined();
  });
});
