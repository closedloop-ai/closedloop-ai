// gardener-support: test and story data, not shipped
import {
  type BranchPageDetail,
  type BranchSelectedPullRequestDetail,
  type BranchSession,
  BranchStatus,
} from "@repo/api/src/types/branch";
import {
  type BranchAssociatedPullRequest,
  type BranchAssociatedPullRequestCollection,
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import {
  type BranchDetailMetricBundle,
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  completePhaseAttribution,
  completeSelectedPullRequestChecks,
  populatedDetail,
} from "../branch-story-metric-fixtures";
import { BRANCH_LIFECYCLE_COMMITS } from "./branch-lifecycle-design-commits";

export const BranchLifecycleState = {
  InProgress: "in-progress",
  Stale: "stale",
  LikelyToLand: "likely-to-land",
  AtRiskOfGoingStale: "at-risk-of-going-stale",
  SessionRunningQuiet: "session-running-quiet",
  NotEnoughInfo: "not-enough-info",
  Merged: "merged",
  PullRequestHistoryUnavailable: "pull-request-history-unavailable",
  Draft: "draft",
  MergedEvidenceUnavailable: "merged-evidence-unavailable",
  ClosedWithoutMerge: "closed-without-merge",
  MultiplePullRequests: "multiple-pull-requests",
} as const;
export type BranchLifecycleState =
  (typeof BranchLifecycleState)[keyof typeof BranchLifecycleState];

const REPO = "closedloop-ai/closedloop-ai";
const BRANCH_NAME = "refactor/iss-5143-remove-timestamp-format-heal";
const HOUR_MS = 60 * 60 * 1000;

const prId = (number: number) => `${REPO}#${number}`;
const prUrl = (number: number) => `https://github.com/${REPO}/pull/${number}`;

const complete = (value: number): BranchMetricResult<number> => ({
  state: BranchMetricAvailability.Complete,
  value,
});
const notApplicable: BranchMetricResult<number> = {
  state: BranchMetricAvailability.NotApplicable,
  value: null,
};
const noData: BranchMetricResult<number> = {
  state: BranchMetricAvailability.NoData,
  value: null,
};
const unavailable: BranchMetricResult<number> = {
  state: BranchMetricAvailability.Unavailable,
  value: null,
};

type SessionSpec = {
  id: string;
  name: string;
  owner: string;
  startedAt: string;
  hours: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  model: string;
};

const OPUS = "claude-opus-5-5";
const FABLE = "claude-fable-5-2";

const SESSIONS: readonly SessionSpec[] = [
  {
    id: "ses-101611",
    name: "Remove the timestamp-format heal",
    owner: "Priya Shah",
    startedAt: "2026-11-16T14:05:00.000Z",
    hours: 1.5,
    costUsd: 9.28,
    inputTokens: 640_000,
    outputTokens: 52_000,
    model: OPUS,
  },
  {
    id: "ses-101640",
    name: "Cover the legacy timestamp readers",
    owner: "Priya Shah",
    startedAt: "2026-11-17T09:20:00.000Z",
    hours: 1,
    costUsd: 4.82,
    inputTokens: 330_000,
    outputTokens: 27_000,
    model: OPUS,
  },
  {
    id: "ses-101702",
    name: "Review: timestamp heal removal",
    owner: "Leo Martins",
    startedAt: "2026-11-18T10:00:00.000Z",
    hours: 0.5,
    costUsd: 3.15,
    inputTokens: 410_000,
    outputTokens: 18_000,
    model: FABLE,
  },
  {
    id: "ses-101733",
    name: "Address review on the heal removal",
    owner: "Priya Shah",
    startedAt: "2026-11-18T15:30:00.000Z",
    hours: 1,
    costUsd: 5.5,
    inputTokens: 380_000,
    outputTokens: 31_000,
    model: OPUS,
  },
];

function sessionsUpTo(count: number): BranchSession[] {
  const [template] = populatedDetail().sessions;
  if (!template) {
    return [];
  }
  return SESSIONS.slice(0, count).map((spec, index) => ({
    ...template,
    sessionId: spec.id,
    slug: spec.id.toUpperCase(),
    name: spec.name,
    ownerUserName: spec.owner,
    startedAt: spec.startedAt,
    endedAt: new Date(
      Date.parse(spec.startedAt) + spec.hours * HOUR_MS
    ).toISOString(),
    isPrimary: index === 0,
    estimatedCostUsd: spec.costUsd,
    inputTokens: spec.inputTokens,
    outputTokens: spec.outputTokens,
    primaryModel: spec.model,
  }));
}

const round2 = (value: number) => Math.round(value * 100) / 100;

function phaseCosts(
  build: number,
  review: number,
  rework: number
): BranchDetailMetricBundle["phaseCostUsd"] {
  return {
    [BranchVisibleLifecyclePhase.Build]: complete(round2(build)),
    [BranchVisibleLifecyclePhase.Review]: complete(round2(review)),
    [BranchVisibleLifecyclePhase.Rework]: complete(round2(rework)),
  };
}

function phaseAttribution(
  startedAt: string,
  costs: { build: number; review: number; rework: number }
): BranchPhaseAttributionResult {
  const base = completePhaseAttribution();
  const shift = Date.parse(startedAt) - (base.segments[0]?.startMs ?? 0);
  const costOf = (phase: string) => {
    if (phase === BranchVisibleLifecyclePhase.Build) {
      return costs.build;
    }
    return phase === BranchVisibleLifecyclePhase.Review
      ? costs.review
      : costs.rework;
  };
  const segments = base.segments
    .filter((segment) => costOf(segment.phase) > 0)
    .map((segment) => ({
      ...segment,
      startMs: segment.startMs + shift,
      endMs: segment.endMs + shift,
      estimatedCostUsd: costOf(segment.phase),
    }));
  return {
    segments,
    rollups: base.rollups
      .filter((rollup) => costOf(rollup.phase) > 0)
      .map((rollup) => ({
        ...rollup,
        estimatedCostUsd: costOf(rollup.phase),
      })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: round2(costs.build + costs.review + costs.rework),
    },
  };
}

type PullRequestSpec = {
  number: number;
  title: string;
  state: GitHubPRState;
  isDraft?: boolean;
  reviewDecision: ReviewDecision | null;
  openedAt: string;
  closedAt?: string | null;
  mergedAt?: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  body: string;
};

function pullRequest(spec: PullRequestSpec): BranchSelectedPullRequestDetail {
  return {
    id: prId(spec.number),
    repositoryFullName: REPO,
    number: spec.number,
    title: spec.title,
    url: prUrl(spec.number),
    state: spec.state,
    isDraft: spec.isDraft ?? false,
    reviewDecision: spec.reviewDecision,
    openedAt: spec.openedAt,
    closedAt: spec.closedAt ?? null,
    mergedAt: spec.mergedAt ?? null,
    body: spec.body,
    headRefOid: String(spec.number).padEnd(40, "a"),
    mergeCommitSha: spec.mergedAt ? String(spec.number).padEnd(40, "c") : null,
    baseRefName: "main",
    authorLogin: "priya-shah",
    changedFiles: spec.changedFiles,
    additions: spec.additions,
    deletions: spec.deletions,
  };
}

function associated(
  pr: BranchSelectedPullRequestDetail
): BranchAssociatedPullRequest {
  return {
    id: pr.id,
    repositoryFullName: pr.repositoryFullName,
    number: pr.number,
    title: pr.title,
    url: pr.url,
    state: pr.state,
    isDraft: pr.isDraft,
    reviewDecision: pr.reviewDecision,
    openedAt: pr.openedAt,
    closedAt: pr.closedAt,
    mergedAt: pr.mergedAt,
  };
}

function collection(
  items: readonly BranchSelectedPullRequestDetail[],
  selectedId: string | null,
  options: {
    reason: BranchAssociatedPullRequestSelectionReason;
    completeness?: BranchAssociatedPullRequestCompletenessState;
  }
): BranchAssociatedPullRequestCollection {
  return {
    items: items.map(associated),
    selectedId,
    selectionReason: options.reason,
    completeness: {
      state:
        options.completeness ??
        BranchAssociatedPullRequestCompletenessState.Complete,
      reasons: [],
      provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
    },
  };
}

const PR_BODY =
  "Removes the read-time heal that rewrote legacy timestamp formats. Every writer has emitted ISO 8601 since ISS-4980, so the heal only masked bad rows. Adds coverage for the two legacy readers that still parse stored values.";

const DRAFT_PR = pullRequest({
  number: 10_141,
  title: "ISS-5143: Remove the timestamp-format heal",
  state: GitHubPRState.Open,
  isDraft: true,
  reviewDecision: null,
  openedAt: "2026-11-17T10:40:00.000Z",
  additions: 61,
  deletions: 118,
  changedFiles: 5,
  body: PR_BODY,
});

const OPEN_PR = pullRequest({
  ...DRAFT_PR,
  number: 10_141,
  title: "ISS-5143: Remove the timestamp-format heal",
  state: GitHubPRState.Open,
  isDraft: false,
  reviewDecision: ReviewDecision.ChangesRequested,
  openedAt: "2026-11-17T10:40:00.000Z",
  additions: 61,
  deletions: 118,
  changedFiles: 5,
  body: PR_BODY,
});

const APPROVED_PR: BranchSelectedPullRequestDetail = {
  ...OPEN_PR,
  reviewDecision: ReviewDecision.Approved,
};

const MERGED_PR = pullRequest({
  number: 10_141,
  title: "ISS-5143: Remove the timestamp-format heal",
  state: GitHubPRState.Merged,
  reviewDecision: ReviewDecision.Approved,
  openedAt: "2026-11-17T10:40:00.000Z",
  closedAt: "2026-11-18T17:05:00.000Z",
  mergedAt: "2026-11-18T17:05:00.000Z",
  additions: 61,
  deletions: 118,
  changedFiles: 5,
  body: PR_BODY,
});

const CLOSED_PR = pullRequest({
  number: 10_141,
  title: "ISS-5143: Remove the timestamp-format heal",
  state: GitHubPRState.Closed,
  reviewDecision: ReviewDecision.ChangesRequested,
  openedAt: "2026-11-17T10:40:00.000Z",
  closedAt: "2026-11-18T11:15:00.000Z",
  mergedAt: null,
  additions: 61,
  deletions: 118,
  changedFiles: 5,
  body: PR_BODY,
});

const SECOND_PR = pullRequest({
  number: 10_168,
  title: "ISS-5143: Drop the heal for new rows only",
  state: GitHubPRState.Merged,
  reviewDecision: ReviewDecision.Approved,
  openedAt: "2026-11-18T14:10:00.000Z",
  closedAt: "2026-11-18T17:05:00.000Z",
  mergedAt: "2026-11-18T17:05:00.000Z",
  additions: 34,
  deletions: 41,
  changedFiles: 3,
  body: "Keeps the heal for rows written before ISS-4980 and stops applying it to new rows. Replaces #10141, which changed the readers too.",
});

const SECOND_PR_FIRST_PUSH_AT = "2026-11-18T12:40:00.000Z";
const SECOND_PR_LEAD_TIME_MS =
  Date.parse("2026-11-18T17:05:00.000Z") - Date.parse(SECOND_PR_FIRST_PUSH_AT);

const CLOSED_PR_FIRST_PUSH_AT = "2026-11-16T14:05:00.000Z";
const CLOSED_PR_ABANDONMENT_MS =
  Date.parse("2026-11-18T11:15:00.000Z") - Date.parse(CLOSED_PR_FIRST_PUSH_AT);

type MomentSpec = {
  sessions: number;
  running?: boolean;
  status: BranchStatus;
  costs: { build: number; review: number; rework: number };
  lastActivityAt: string;
  locPerDollar: BranchMetricResult<number>;
  leadTimeMs: BranchMetricResult<number>;
  abandonmentTimeMs: BranchMetricResult<number>;
  pullRequest: BranchSelectedPullRequestDetail | null;
  associatedPullRequests: BranchAssociatedPullRequestCollection;
  checksStatus: ChecksStatus | null;
};

function moment(spec: MomentSpec): BranchPageDetail {
  const base = populatedDetail();
  const sessions = sessionsUpTo(spec.sessions).map((session, index, all) =>
    spec.running && index === all.length - 1
      ? { ...session, endedAt: null }
      : session
  );
  const totalCostUsd = round2(
    spec.costs.build + spec.costs.review + spec.costs.rework
  );
  const pr = spec.pullRequest;
  return {
    ...base,
    ...(pr ? pullRequestFields(pr) : NO_PULL_REQUEST_FIELDS),
    id: "branch-iss-5143",
    branchName: BRANCH_NAME,
    repoFullName: REPO,
    owner: "priya-shah",
    status: spec.status,
    checksStatus: spec.checksStatus,
    estimatedCostUsd: totalCostUsd,
    lastActivityAt: spec.lastActivityAt,
    commits: BRANCH_LIFECYCLE_COMMITS.filter(
      (commit) => commit.committedAt <= spec.lastActivityAt
    ),
    sessions,
    sessionIds: sessions.map((session) => session.sessionId),
    linkedPrNumbers: spec.associatedPullRequests.items.map(
      (item) => item.number
    ),
    linkedArtifacts: [{ slug: "ISS-5143" }],
    associatedPullRequests: spec.associatedPullRequests,
    phaseAttribution: phaseAttribution(
      SESSIONS[0]?.startedAt ?? "2026-11-16T14:05:00.000Z",
      spec.costs
    ),
    canonicalMetrics: {
      locPerDollar: spec.locPerDollar,
      phaseCostUsd: phaseCosts(
        spec.costs.build,
        spec.costs.review,
        spec.costs.rework
      ),
      totalCostUsd: complete(totalCostUsd),
      leadTimeMs: spec.leadTimeMs,
      abandonmentTimeMs: spec.abandonmentTimeMs,
      idleTimeMs: complete(3 * HOUR_MS),
    },
  };
}

type PullRequestFields = Pick<
  BranchPageDetail,
  | "prNumber"
  | "prTitle"
  | "prState"
  | "prUrl"
  | "prBody"
  | "prBodyHtmlUrl"
  | "headSha"
  | "mergeCommitSha"
  | "mergedAt"
  | "closedAt"
  | "openedAt"
  | "reviewDecision"
  | "additions"
  | "deletions"
  | "filesChanged"
  | "checksTotal"
  | "selectedPullRequestChecksProjection"
  | "selectedPullRequestChecks"
  | "selectedPullRequest"
>;

const NO_PULL_REQUEST_FIELDS: PullRequestFields = {
  prNumber: null,
  prTitle: null,
  prState: null,
  prUrl: null,
  prBody: null,
  prBodyHtmlUrl: null,
  headSha: null,
  mergeCommitSha: null,
  mergedAt: null,
  closedAt: null,
  openedAt: null,
  reviewDecision: null,
  additions: null,
  deletions: null,
  filesChanged: null,
  checksTotal: null,
  selectedPullRequestChecksProjection: undefined,
  selectedPullRequestChecks: undefined,
  selectedPullRequest: null,
};

function pullRequestFields(
  pr: BranchSelectedPullRequestDetail
): PullRequestFields {
  return {
    prNumber: pr.number,
    prTitle: pr.title,
    prState: pr.state,
    prUrl: pr.url,
    prBody: pr.body,
    prBodyHtmlUrl: pr.url,
    headSha: pr.headRefOid,
    mergeCommitSha: pr.mergeCommitSha,
    mergedAt: pr.mergedAt,
    closedAt: pr.closedAt,
    openedAt: pr.openedAt,
    reviewDecision: pr.reviewDecision,
    additions: pr.additions ?? null,
    deletions: pr.deletions ?? null,
    filesChanged: pr.changedFiles ?? null,
    checksTotal: 3,
    selectedPullRequestChecksProjection:
      populatedDetail().selectedPullRequestChecksProjection,
    selectedPullRequestChecks: completeSelectedPullRequestChecks({
      headSha: pr.headRefOid ?? "a".repeat(40),
      number: pr.number,
      url: pr.url ?? "",
    }),
    selectedPullRequest: pr,
  };
}

const PRE_PR_COSTS = { build: 9.28, review: 0, rework: 0 };
const DRAFT_COSTS = { build: 14.1, review: 0, rework: 0 };
const OPEN_COSTS = { build: 14.1, review: 3.15, rework: 0 };
const DONE_COSTS = { build: 14.1, review: 3.15, rework: 5.5 };

const noPullRequests = (
  completeness: BranchAssociatedPullRequestCompletenessState
) =>
  collection([], null, {
    reason: BranchAssociatedPullRequestSelectionReason.None,
    completeness,
  });

const CHANGES_REQUESTED_MOMENT = moment({
  sessions: 3,
  status: BranchStatus.Review,
  costs: OPEN_COSTS,
  lastActivityAt: "2026-11-18T10:30:00.000Z",
  locPerDollar: complete(10.4),
  leadTimeMs: notApplicable,
  abandonmentTimeMs: notApplicable,
  pullRequest: OPEN_PR,
  associatedPullRequests: collection([OPEN_PR], OPEN_PR.id, {
    reason: BranchAssociatedPullRequestSelectionReason.Active,
  }),
  checksStatus: ChecksStatus.Passing,
});

const MOMENTS: Readonly<Record<BranchLifecycleState, BranchPageDetail>> = {
  [BranchLifecycleState.InProgress]: moment({
    sessions: 1,
    running: true,
    status: BranchStatus.Open,
    costs: PRE_PR_COSTS,
    lastActivityAt: "2026-11-16T15:12:00.000Z",
    locPerDollar: noData,
    leadTimeMs: notApplicable,
    abandonmentTimeMs: notApplicable,
    pullRequest: null,
    associatedPullRequests: noPullRequests(
      BranchAssociatedPullRequestCompletenessState.Complete
    ),
    checksStatus: null,
  }),
  [BranchLifecycleState.PullRequestHistoryUnavailable]: moment({
    sessions: 1,
    running: true,
    status: BranchStatus.Open,
    costs: PRE_PR_COSTS,
    lastActivityAt: "2026-11-16T15:12:00.000Z",
    locPerDollar: noData,
    leadTimeMs: unavailable,
    abandonmentTimeMs: unavailable,
    pullRequest: null,
    associatedPullRequests: noPullRequests(
      BranchAssociatedPullRequestCompletenessState.Unavailable
    ),
    checksStatus: null,
  }),
  [BranchLifecycleState.Draft]: moment({
    sessions: 2,
    running: true,
    status: BranchStatus.Draft,
    costs: DRAFT_COSTS,
    lastActivityAt: "2026-11-17T10:40:00.000Z",
    locPerDollar: complete(12.7),
    leadTimeMs: notApplicable,
    abandonmentTimeMs: notApplicable,
    pullRequest: DRAFT_PR,
    associatedPullRequests: collection([DRAFT_PR], DRAFT_PR.id, {
      reason: BranchAssociatedPullRequestSelectionReason.Active,
    }),
    checksStatus: ChecksStatus.Passing,
  }),
  [BranchLifecycleState.Stale]: CHANGES_REQUESTED_MOMENT,
  [BranchLifecycleState.AtRiskOfGoingStale]: CHANGES_REQUESTED_MOMENT,
  [BranchLifecycleState.LikelyToLand]: moment({
    sessions: 3,
    status: BranchStatus.Review,
    costs: OPEN_COSTS,
    lastActivityAt: "2026-11-18T13:05:00.000Z",
    locPerDollar: complete(10.4),
    leadTimeMs: notApplicable,
    abandonmentTimeMs: notApplicable,
    pullRequest: APPROVED_PR,
    associatedPullRequests: collection([APPROVED_PR], APPROVED_PR.id, {
      reason: BranchAssociatedPullRequestSelectionReason.Active,
    }),
    checksStatus: ChecksStatus.Passing,
  }),
  [BranchLifecycleState.SessionRunningQuiet]: moment({
    sessions: 1,
    running: true,
    status: BranchStatus.Open,
    costs: PRE_PR_COSTS,
    lastActivityAt: "2026-11-16T15:12:00.000Z",
    locPerDollar: noData,
    leadTimeMs: notApplicable,
    abandonmentTimeMs: notApplicable,
    pullRequest: null,
    associatedPullRequests: noPullRequests(
      BranchAssociatedPullRequestCompletenessState.Complete
    ),
    checksStatus: null,
  }),
  [BranchLifecycleState.NotEnoughInfo]: {
    ...moment({
      sessions: 1,
      status: BranchStatus.Open,
      costs: PRE_PR_COSTS,
      lastActivityAt: "",
      locPerDollar: noData,
      leadTimeMs: notApplicable,
      abandonmentTimeMs: notApplicable,
      pullRequest: null,
      associatedPullRequests: noPullRequests(
        BranchAssociatedPullRequestCompletenessState.Unavailable
      ),
      checksStatus: null,
    }),
    canonicalLastActiveAt: {
      state: BranchMetricAvailability.Unavailable,
      value: null,
    },
  },
  [BranchLifecycleState.Merged]: moment({
    sessions: 4,
    status: BranchStatus.Merged,
    costs: DONE_COSTS,
    lastActivityAt: "2026-11-18T17:05:00.000Z",
    locPerDollar: complete(7.9),
    leadTimeMs: complete(54 * HOUR_MS + 25 * 60 * 1000),
    abandonmentTimeMs: notApplicable,
    pullRequest: MERGED_PR,
    associatedPullRequests: collection([MERGED_PR], MERGED_PR.id, {
      reason: BranchAssociatedPullRequestSelectionReason.MostRecentTerminal,
    }),
    checksStatus: ChecksStatus.Passing,
  }),
  [BranchLifecycleState.MergedEvidenceUnavailable]: moment({
    sessions: 4,
    status: BranchStatus.Merged,
    costs: DONE_COSTS,
    lastActivityAt: "2026-11-18T17:05:00.000Z",
    locPerDollar: complete(7.9),
    leadTimeMs: unavailable,
    abandonmentTimeMs: notApplicable,
    pullRequest: MERGED_PR,
    associatedPullRequests: collection([MERGED_PR], MERGED_PR.id, {
      reason: BranchAssociatedPullRequestSelectionReason.MostRecentTerminal,
    }),
    checksStatus: ChecksStatus.Passing,
  }),
  [BranchLifecycleState.ClosedWithoutMerge]: {
    ...moment({
      sessions: 3,
      status: BranchStatus.Closed,
      costs: OPEN_COSTS,
      lastActivityAt: "2026-11-18T11:15:00.000Z",
      locPerDollar: complete(10.4),
      leadTimeMs: notApplicable,
      abandonmentTimeMs: complete(CLOSED_PR_ABANDONMENT_MS),
      pullRequest: CLOSED_PR,
      associatedPullRequests: collection([CLOSED_PR], CLOSED_PR.id, {
        reason: BranchAssociatedPullRequestSelectionReason.MostRecentTerminal,
      }),
      checksStatus: ChecksStatus.Passing,
    }),
    phaseAttribution: closedWithoutMergeAttribution(),
  },
  [BranchLifecycleState.MultiplePullRequests]: {
    ...moment({
      sessions: 4,
      status: BranchStatus.Merged,
      costs: DONE_COSTS,
      lastActivityAt: "2026-11-18T17:05:00.000Z",
      locPerDollar: complete(11.2),
      leadTimeMs: complete(SECOND_PR_LEAD_TIME_MS),
      abandonmentTimeMs: notApplicable,
      pullRequest: SECOND_PR,
      associatedPullRequests: collection([SECOND_PR, CLOSED_PR], SECOND_PR.id, {
        reason: BranchAssociatedPullRequestSelectionReason.MostRecentTerminal,
      }),
      checksStatus: ChecksStatus.Passing,
    }),
    phaseAttribution: multiplePullRequestsAttribution(),
  },
};

export function branchLifecycleDetail(
  state: BranchLifecycleState
): BranchPageDetail {
  return MOMENTS[state];
}

export function branchLifecycleDetailForPullRequest(
  state: BranchLifecycleState,
  pullRequestId: string
): BranchPageDetail {
  const detail = MOMENTS[state];
  if (
    state !== BranchLifecycleState.MultiplePullRequests ||
    pullRequestId !== CLOSED_PR.id
  ) {
    return detail;
  }
  return {
    ...detail,
    ...pullRequestFields(CLOSED_PR),
    status: BranchStatus.Closed,
    associatedPullRequests: {
      ...detail.associatedPullRequests,
      items: detail.associatedPullRequests?.items ?? [],
      selectedId: CLOSED_PR.id,
      selectionReason: BranchAssociatedPullRequestSelectionReason.Explicit,
      completeness: detail.associatedPullRequests?.completeness ?? {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
        reasons: [],
        provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
      },
    },
    canonicalMetrics: detail.canonicalMetrics
      ? {
          ...detail.canonicalMetrics,
          leadTimeMs: notApplicable,
          abandonmentTimeMs: complete(CLOSED_PR_ABANDONMENT_MS),
        }
      : detail.canonicalMetrics,
  };
}

export const BRANCH_LIFECYCLE_FILES: Readonly<
  Record<
    string,
    readonly { additions: number; deletions: number; path: string }[]
  >
> = {
  [prId(10_141)]: [
    {
      additions: 12,
      deletions: 74,
      path: "packages/lib/timestamps/heal-legacy-format.ts",
    },
    {
      additions: 9,
      deletions: 28,
      path: "packages/lib/timestamps/parse-stored-timestamp.ts",
    },
    {
      additions: 17,
      deletions: 10,
      path: "packages/api/src/readers/session-row-reader.ts",
    },
    {
      additions: 14,
      deletions: 6,
      path: "packages/api/src/readers/artifact-row-reader.ts",
    },
    {
      additions: 9,
      deletions: 0,
      path: "packages/lib/timestamps/__tests__/parse-stored-timestamp.test.ts",
    },
  ],
  [prId(10_168)]: [
    {
      additions: 11,
      deletions: 35,
      path: "packages/lib/timestamps/heal-legacy-format.ts",
    },
    {
      additions: 14,
      deletions: 6,
      path: "packages/api/src/writers/session-row-writer.ts",
    },
    {
      additions: 9,
      deletions: 0,
      path: "packages/lib/timestamps/__tests__/heal-legacy-format.test.ts",
    },
  ],
};

function multiplePullRequestsAttribution(): BranchPhaseAttributionResult {
  const at = (iso: string) => Date.parse(iso);
  const segments = [
    lifecycleSegment(
      BranchVisibleLifecyclePhase.Build,
      at(CLOSED_PR_FIRST_PUSH_AT),
      at("2026-11-16T15:35:00.000Z"),
      9.28
    ),
    lifecycleSegment(
      BranchVisibleLifecyclePhase.Review,
      at("2026-11-17T13:00:00.000Z"),
      at("2026-11-17T13:30:00.000Z"),
      1.65
    ),
    lifecycleSegment(
      BranchVisibleLifecyclePhase.Build,
      at(SECOND_PR_FIRST_PUSH_AT),
      at("2026-11-18T13:40:00.000Z"),
      4.82
    ),
    lifecycleSegment(
      BranchVisibleLifecyclePhase.Review,
      at("2026-11-18T14:30:00.000Z"),
      at("2026-11-18T15:00:00.000Z"),
      1.5
    ),
    lifecycleSegment(
      BranchVisibleLifecyclePhase.Rework,
      at("2026-11-18T15:30:00.000Z"),
      at("2026-11-18T16:30:00.000Z"),
      5.5
    ),
  ];
  return attributionFrom(
    segments,
    DONE_COSTS.build + DONE_COSTS.review + DONE_COSTS.rework
  );
}

function closedWithoutMergeAttribution(): BranchPhaseAttributionResult {
  const at = (iso: string) => Date.parse(iso);
  return attributionFrom(
    [
      lifecycleSegment(
        BranchVisibleLifecyclePhase.Build,
        at(CLOSED_PR_FIRST_PUSH_AT),
        at("2026-11-16T15:35:00.000Z"),
        9.28
      ),
      lifecycleSegment(
        BranchVisibleLifecyclePhase.Build,
        at("2026-11-17T09:20:00.000Z"),
        at("2026-11-17T10:20:00.000Z"),
        4.82
      ),
      lifecycleSegment(
        BranchVisibleLifecyclePhase.Review,
        at("2026-11-18T10:00:00.000Z"),
        at("2026-11-18T10:30:00.000Z"),
        3.15
      ),
    ],
    OPEN_COSTS.build + OPEN_COSTS.review + OPEN_COSTS.rework
  );
}

function attributionFrom(
  segments: ReturnType<typeof lifecycleSegment>[],
  subtotalUsd: number
): BranchPhaseAttributionResult {
  const phases = [
    BranchVisibleLifecyclePhase.Build,
    BranchVisibleLifecyclePhase.Review,
    BranchVisibleLifecyclePhase.Rework,
  ];
  return {
    segments,
    rollups: phases
      .map((phase) => {
        const own = segments.filter((segment) => segment.phase === phase);
        const sum = (pick: (segment: (typeof own)[number]) => number) =>
          own.reduce((total, segment) => total + pick(segment), 0);
        return {
          phase,
          estimatedCostUsd: round2(sum((segment) => segment.estimatedCostUsd)),
          inputTokens: sum((segment) => segment.inputTokens),
          outputTokens: sum((segment) => segment.outputTokens),
          cacheReadTokens: sum((segment) => segment.cacheReadTokens),
          cacheWriteTokens: sum((segment) => segment.cacheWriteTokens),
          durationMs: sum((segment) => segment.endMs - segment.startMs),
          sessionCount: own.length,
        };
      })
      .filter((rollup) => rollup.sessionCount > 0),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: round2(subtotalUsd),
    },
  };
}

function lifecycleSegment(
  phase: BranchVisibleLifecyclePhase,
  startMs: number,
  endMs: number,
  estimatedCostUsd: number
) {
  return {
    sessionId: `lifecycle-${phase}-${startMs}`,
    sequence: 0,
    phase,
    startMs,
    endMs,
    estimatedCostUsd,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 100,
    cacheWriteTokens: 50,
    evidenceIds: [`lifecycle-${phase}-${startMs}-evidence`],
  };
}
