import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { GitHubPRState } from "@repo/api/src/types/github";
import { describe, expect, it } from "vitest";
import { populatedDetail } from "../../branch-story-metric-fixtures";
import {
  BRANCH_OUTCOME_LIKELY_TO_LAND,
  BRANCH_OUTCOME_NOT_ENOUGH_INFO,
  BRANCH_OUTCOME_PR_CLOSED,
  BRANCH_OUTCOME_SESSION_RUNNING,
  BRANCH_OUTCOME_WONT_GO_STALE,
  BRANCH_STALE_AFTER_MS,
  BranchExpectedOutcomeKind,
  BranchLifecycleFamily,
  branchExpectedOutcome,
  branchLastActivityMs,
  branchLifecycleFamily,
} from "../branch-lifecycle-outcome";

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse("2026-11-20T12:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(NOW - hours * HOUR_MS).toISOString();

function branch(overrides: Partial<BranchPageDetail> = {}): BranchPageDetail {
  const base = populatedDetail();
  return {
    ...base,
    status: BranchStatus.Open,
    prNumber: null,
    prState: null,
    prUrl: null,
    reviewDecision: null,
    checksStatus: null,
    mergedAt: null,
    selectedPullRequest: null,
    associatedPullRequests: undefined,
    lastActivityAt: hoursAgo(0),
    ...overrides,
  };
}

function withOpenPullRequest(
  overrides: Partial<BranchPageDetail> = {}
): BranchPageDetail {
  return branch({
    status: BranchStatus.Review,
    prNumber: 7,
    prState: GitHubPRState.Open,
    reviewDecision: ReviewDecision.Approved,
    checksStatus: ChecksStatus.Passing,
    ...overrides,
  });
}

function running(detail: BranchPageDetail): BranchPageDetail {
  return {
    ...detail,
    sessions: detail.sessions.map((session) => ({ ...session, endedAt: null })),
  };
}

describe("ISS-6952 branchLastActivityMs", () => {
  it("reads the legacy timestamp when no canonical result was sent", () => {
    expect(branchLastActivityMs(branch({ lastActivityAt: hoursAgo(2) }))).toBe(
      NOW - 2 * HOUR_MS
    );
  });

  it("treats the empty-string sentinel and garbage as unknown", () => {
    expect(branchLastActivityMs(branch({ lastActivityAt: "" }))).toBeNull();
    expect(branchLastActivityMs(branch({ lastActivityAt: "soon" }))).toBeNull();
  });

  it("prefers a canonical value and never falls back past an unavailable one", () => {
    expect(
      branchLastActivityMs(
        branch({
          lastActivityAt: hoursAgo(9),
          canonicalLastActiveAt: {
            state: BranchMetricAvailability.Complete,
            value: hoursAgo(3),
          },
        })
      )
    ).toBe(NOW - 3 * HOUR_MS);
    expect(
      branchLastActivityMs(
        branch({
          lastActivityAt: hoursAgo(9),
          canonicalLastActiveAt: {
            state: BranchMetricAvailability.Unavailable,
            value: null,
          },
        })
      )
    ).toBeNull();
  });
});

describe("ISS-6952 branchLifecycleFamily", () => {
  it("is In progress while a session runs, even when merged or quiet", () => {
    const quiet = branch({ lastActivityAt: hoursAgo(24 * 10) });
    expect(branchLifecycleFamily(running(quiet), NOW)).toBe(
      BranchLifecycleFamily.InProgress
    );
  });

  it("is Merged when any pull request merged", () => {
    expect(branchLifecycleFamily(populatedDetail(), NOW)).toBe(
      BranchLifecycleFamily.Merged
    );
  });

  it("turns Stale exactly at the threshold", () => {
    const thresholdHours = BRANCH_STALE_AFTER_MS / HOUR_MS;
    expect(
      branchLifecycleFamily(
        branch({ lastActivityAt: hoursAgo(thresholdHours - 1) }),
        NOW
      )
    ).toBe(BranchLifecycleFamily.InProgress);
    expect(
      branchLifecycleFamily(
        branch({ lastActivityAt: hoursAgo(thresholdHours) }),
        NOW
      )
    ).toBe(BranchLifecycleFamily.Stale);
  });

  it("never calls a branch Stale when its last activity is unknown", () => {
    expect(branchLifecycleFamily(branch({ lastActivityAt: "" }), NOW)).toBe(
      BranchLifecycleFamily.InProgress
    );
  });
});

describe("ISS-6952 branchExpectedOutcome", () => {
  it("states nothing for a Stale or Merged branch", () => {
    expect(
      branchExpectedOutcome(branch({ lastActivityAt: hoursAgo(24 * 5) }), NOW)
    ).toBeNull();
    expect(branchExpectedOutcome(populatedDetail(), NOW)).toBeNull();
  });

  it("is Likely to land for an open, approved PR with green checks", () => {
    expect(branchExpectedOutcome(withOpenPullRequest(), NOW)).toEqual({
      kind: BranchExpectedOutcomeKind.LikelyToLand,
      text: BRANCH_OUTCOME_LIKELY_TO_LAND,
    });
  });

  it("is Won't land for a PR closed without merge", () => {
    expect(
      branchExpectedOutcome(
        withOpenPullRequest({ prState: GitHubPRState.Closed }),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.WontLand,
      text: BRANCH_OUTCOME_PR_CLOSED,
    });
  });

  it("never reads Likely to land for a merged PR while a session runs", () => {
    const merged = running(
      withOpenPullRequest({
        status: BranchStatus.Merged,
        prState: GitHubPRState.Merged,
        mergedAt: hoursAgo(2),
      })
    );
    const openButMerged = running(
      withOpenPullRequest({ mergedAt: hoursAgo(2) })
    );
    for (const detail of [merged, openButMerged]) {
      expect(branchLifecycleFamily(detail, NOW)).toBe(
        BranchLifecycleFamily.InProgress
      );
      expect(branchExpectedOutcome(detail, NOW)).toEqual({
        kind: BranchExpectedOutcomeKind.Pending,
        text: RUNNING_FRESH,
      });
    }
  });

  it("counts down to stale from last activity when there is no PR", () => {
    expect(branchExpectedOutcome(branch(), NOW)).toEqual({
      kind: BranchExpectedOutcomeKind.Pending,
      text: "Goes stale in 3 days without activity",
    });
  });

  it("floors the countdown so it never overstates the time left", () => {
    expect(
      branchExpectedOutcome(branch({ lastActivityAt: hoursAgo(12) }), NOW)
    ).toEqual({
      kind: BranchExpectedOutcomeKind.Pending,
      text: "Goes stale in 2 days without activity",
    });
    expect(
      branchExpectedOutcome(branch({ lastActivityAt: hoursAgo(48.4) }), NOW)
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Goes stale in 23 hours without activity",
    });
  });

  it("is At risk under a day from going stale", () => {
    expect(
      branchExpectedOutcome(branch({ lastActivityAt: hoursAgo(60) }), NOW)
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Goes stale in 12 hours without activity",
    });
    expect(
      branchExpectedOutcome(branch({ lastActivityAt: hoursAgo(71.5) }), NOW)
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Goes stale within the hour without activity",
    });
  });

  it("names what blocks an open PR, then the countdown", () => {
    const cases: [
      Partial<BranchPageDetail>,
      string,
      BranchExpectedOutcomeKind,
    ][] = [
      [
        { status: BranchStatus.Draft },
        "Draft PR · goes stale in 3 days without activity",
        BranchExpectedOutcomeKind.Pending,
      ],
      [
        { checksStatus: ChecksStatus.Failing },
        "Checks failing · goes stale in 3 days without activity",
        BranchExpectedOutcomeKind.AtRisk,
      ],
      [
        { reviewDecision: ReviewDecision.ChangesRequested },
        "Changes requested · goes stale in 3 days without activity",
        BranchExpectedOutcomeKind.AtRisk,
      ],
      [
        { reviewDecision: null },
        "Waiting on review · goes stale in 3 days without activity",
        BranchExpectedOutcomeKind.Pending,
      ],
      [
        { checksStatus: ChecksStatus.Pending },
        "Approved, waiting on checks · goes stale in 3 days without activity",
        BranchExpectedOutcomeKind.Pending,
      ],
    ];
    for (const [overrides, text, kind] of cases) {
      expect(
        branchExpectedOutcome(withOpenPullRequest(overrides), NOW)
      ).toEqual({ kind, text });
    }
  });

  it("keeps the PR clause and drops the countdown when activity is unknown", () => {
    expect(
      branchExpectedOutcome(
        withOpenPullRequest({
          reviewDecision: ReviewDecision.ChangesRequested,
          lastActivityAt: "",
        }),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Changes requested",
    });
  });

  it("says Not enough info yet with no session, no PR and no known activity", () => {
    expect(branchExpectedOutcome(branch({ lastActivityAt: "" }), NOW)).toEqual({
      kind: BranchExpectedOutcomeKind.NotEnoughInfo,
      text: BRANCH_OUTCOME_NOT_ENOUGH_INFO,
    });
  });
});

const RUNNING_FRESH = `${BRANCH_OUTCOME_SESSION_RUNNING} · ${BRANCH_OUTCOME_WONT_GO_STALE}`;

describe("ISS-6952 branchExpectedOutcome while a session runs (round 6)", () => {
  it("states the session and the quiet days for Marisol's case", () => {
    const detail = running(branch({ lastActivityAt: hoursAgo(24 * 4 + 5) }));
    expect(branchLifecycleFamily(detail, NOW)).toBe(
      BranchLifecycleFamily.InProgress
    );
    expect(branchExpectedOutcome(detail, NOW)).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Session running · no activity in 4 days",
    });
  });

  it("starts the quiet clause exactly at the stale threshold", () => {
    const thresholdHours = BRANCH_STALE_AFTER_MS / HOUR_MS;
    expect(
      branchExpectedOutcome(
        running(branch({ lastActivityAt: hoursAgo(thresholdHours) })),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Session running · no activity in 3 days",
    });
  });

  it("never counts down while a session runs", () => {
    for (const hours of [0, 12, 60, 71.5]) {
      expect(
        branchExpectedOutcome(
          running(branch({ lastActivityAt: hoursAgo(hours) })),
          NOW
        )
      ).toEqual({
        kind: BranchExpectedOutcomeKind.Pending,
        text: RUNNING_FRESH,
      });
    }
  });

  it("never says Not enough info while a session runs", () => {
    expect(
      branchExpectedOutcome(running(branch({ lastActivityAt: "" })), NOW)
    ).toEqual({ kind: BranchExpectedOutcomeKind.Pending, text: RUNNING_FRESH });
  });

  it("joins the PR clause, then the quiet clause", () => {
    expect(
      branchExpectedOutcome(
        running(withOpenPullRequest({ reviewDecision: null })),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.Pending,
      text: "Session running · waiting on review",
    });
    expect(
      branchExpectedOutcome(
        running(
          withOpenPullRequest({
            reviewDecision: ReviewDecision.ChangesRequested,
            lastActivityAt: hoursAgo(24 * 5),
          })
        ),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.AtRisk,
      text: "Session running · changes requested · no activity in 5 days",
    });
  });

  it("keeps Likely to land and Won't land ahead of the session", () => {
    expect(branchExpectedOutcome(running(withOpenPullRequest()), NOW)).toEqual({
      kind: BranchExpectedOutcomeKind.LikelyToLand,
      text: BRANCH_OUTCOME_LIKELY_TO_LAND,
    });
    expect(
      branchExpectedOutcome(
        running(withOpenPullRequest({ prState: GitHubPRState.Closed })),
        NOW
      )
    ).toEqual({
      kind: BranchExpectedOutcomeKind.WontLand,
      text: BRANCH_OUTCOME_PR_CLOSED,
    });
  });
});
