import type { ArtifactParentSummary } from "./artifact-parent.ts";
import type { BranchActivityEvidenceProjection } from "./branch-activity.ts";
import type {
  BranchAssociatedPullRequest,
  BranchAssociatedPullRequestCollection,
} from "./branch-associated-pull-request.js";
import type { BranchViewCheckProjection } from "./branch-check-projection.js";
import type { ChecksStatus, ReviewDecision } from "./branch-checks.js";
import type { BranchCostFields } from "./branch-cost.ts";
import type {
  BranchCollaborators,
  BranchOwnerIdentity,
} from "./branch-identity.ts";
import type { BranchLastActiveCohort } from "./branch-list-cohort.ts";
import type * as BranchListContract from "./branch-list-contract.ts";
import type {
  BranchDetailMetricBundle,
  BranchListMetricBundle,
  BranchMetricResult,
  BranchMetricSelectedCycle,
} from "./branch-metrics.js";
import type {
  BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "./branch-phase-attribution.js";
import type { CanonicalBranchProjectionV1 } from "./branch-projection.ts";
import { normalizeRepoFullName as normalizeRepositoryFullName } from "./branch-repository.ts";
import type { BranchSelectedPullRequestChecksResponse } from "./branch-selected-pull-request-checks.ts";
import type { BranchSessionBaseFields } from "./branch-session-base.ts";
import type {
  BranchTraceResponse as CanonicalBranchTraceResponse,
  MergedTraceItem as CanonicalMergedTraceItem,
} from "./branch-trace.ts";
import type {
  BranchUsageActorBucket as CanonicalBranchUsageActorBucket,
  BranchUsageHourBucket as CanonicalBranchUsageHourBucket,
  BranchUsagePhaseStack as CanonicalBranchUsagePhaseStack,
  BranchUsageSummary as CanonicalBranchUsageSummary,
} from "./branch-usage.js";
import type { Priority } from "./common.ts";
import type { CustomFieldValueDetail } from "./custom-field.ts";
import type { GitHubPRState } from "./github.js";
import type { GitHubActorType } from "./github-actor.ts";
import type { PriorityFilterValue } from "./priority-filter.ts";
import type { ReadSource } from "./read-source.js";
import type { SessionCostAggregate } from "./session-cost-aggregate.ts";
import type { ArtifactTagPermissions, TagSummary } from "./tag.js";

import { ArtifactTagAvailability } from "./tag.ts";
import type { BasicUser } from "./user.ts";

export const BranchStatus = {
  Open: "open",
  Review: "review",
  Merged: "merged",
  Draft: "draft",
  Blocked: "blocked",
  Closed: "closed",
} as const;
export type BranchStatus = (typeof BranchStatus)[keyof typeof BranchStatus];

export function isBranchStatus(raw: string): raw is BranchStatus {
  return Object.values<string>(BranchStatus).includes(raw);
}

export type BranchPrState = GitHubPRState;

export const BranchPhase = {
  Plan: "plan",
  Implement: "implement",
  Review: "review",
  Rework: "rework",
  Verify: "verify",
} as const;
export type BranchPhase = (typeof BranchPhase)[keyof typeof BranchPhase];

export const BranchSessionRole = {
  Build: "build",
  Review: "review",
  Related: "related",
} as const;
export type BranchSessionRole =
  (typeof BranchSessionRole)[keyof typeof BranchSessionRole];

export const BranchParticipationKind = {
  Wrote: "wrote",
  Reviewed: "reviewed",
} as const;
export type BranchParticipationKind =
  (typeof BranchParticipationKind)[keyof typeof BranchParticipationKind];

export const BranchLifecyclePhase = {
  Build: "build",
  Review: "review",
  Rework: "rework",
  Unknown: "unknown",
} as const;
export type BranchLifecyclePhase =
  (typeof BranchLifecyclePhase)[keyof typeof BranchLifecyclePhase];

export const BranchLifecycleBoundaryKind = {
  SessionStart: "session_start",
  BranchWrite: "branch_write",
  PrRaised: "pr_raised",
  ReviewFeedback: "review_feedback",
  ReadOnlyReference: "read_only_reference",
  UnknownEvidence: "unknown_evidence",
  SessionEnd: "session_end",
} as const;
export type BranchLifecycleBoundaryKind =
  (typeof BranchLifecycleBoundaryKind)[keyof typeof BranchLifecycleBoundaryKind];

export const BranchBillingMode = {
  Subscription: "subscription",
  Api: "api",
} as const;
export type BranchBillingMode =
  (typeof BranchBillingMode)[keyof typeof BranchBillingMode];

export const BranchViewerScope = {
  Organization: "organization",
  Self: "self",
} as const;
export type BranchViewerScope =
  (typeof BranchViewerScope)[keyof typeof BranchViewerScope];

export const BranchKpiState = {
  Available: "available",
  Gated: "gated",
  Unavailable: "unavailable",
} as const;
export type BranchKpiState =
  (typeof BranchKpiState)[keyof typeof BranchKpiState];

export const BranchDataState = {
  Ready: "ready",
  AwaitingSync: "awaiting_sync",
  NotPresent: "not_present",
  NoSessions: "no_sessions",
} as const;
export type BranchDataState =
  (typeof BranchDataState)[keyof typeof BranchDataState];

export const BranchTagAvailability = ArtifactTagAvailability;
export type BranchTagAvailability = ArtifactTagAvailability;

export type BranchTagPermissions = ArtifactTagPermissions;

export const BranchRefreshStatus = {
  Refreshed: "refreshed",
  Stale: "stale",
  NotApplicable: "not_applicable",
  Retryable: "retryable",
  Failed: "failed",
} as const;
export type BranchRefreshStatus =
  (typeof BranchRefreshStatus)[keyof typeof BranchRefreshStatus];

export const BranchRefreshReason = {
  AlreadyRefreshing: "already_refreshing",
  BudgetExhausted: "budget_exhausted",
  GitHubIdentityExpired: "github_identity_expired",
  GitHubIdentityInsufficientScope: "github_identity_insufficient_scope",
  GitHubIdentityRequired: "github_identity_required",
  GuardedWriteFailed: "guarded_write_failed",
  InvalidBranchId: "invalid_branch_id",
  NoCurrentPullRequest: "no_current_pull_request",
  NotFound: "not_found",
  ProviderRateLimited: "provider_rate_limited",
  ProviderUnavailable: "provider_unavailable",
} as const;
export type BranchRefreshReason =
  (typeof BranchRefreshReason)[keyof typeof BranchRefreshReason];

export const BranchCloudHydrationStatus = {
  NotConnected: "not_connected",
  CredentialMissing: "credential_missing",
  Fresh: "fresh",
  Stale: "stale",
  Failed: "failed",
} as const;
export type BranchCloudHydrationStatus =
  (typeof BranchCloudHydrationStatus)[keyof typeof BranchCloudHydrationStatus];

export const BranchCommentsState = {
  UnsyncedUnknown: "unsynced_unknown",
  Populated: "populated",
  SyncedEmpty: "synced_empty",
  ProviderError: "provider_error",
  StaleMixed: "stale_mixed",
  OverLimitTruncated: "over_limit_truncated",
  ForbiddenMismatch: "forbidden_mismatch",
} as const;
export type BranchCommentsState =
  (typeof BranchCommentsState)[keyof typeof BranchCommentsState];

export const BranchCommentsFailureReason = {
  RateLimit: "rate_limit",
  SecondaryLimit: "secondary_limit",
  Timeout: "timeout",
  Auth: "auth",
  NotFound: "not_found",
  ForbiddenMismatch: "forbidden_mismatch",
  ProviderUnavailable: "provider_unavailable",
  ProviderError: "provider_error",
} as const;
export type BranchCommentsFailureReason =
  (typeof BranchCommentsFailureReason)[keyof typeof BranchCommentsFailureReason];

export const BranchCommentsBudget = {
  MaxComments: 100,
  PageSize: 50,
  MaxBodyBytes: 16 * 1024,
  MaxResponseBytes: 512 * 1024,
} as const;

export const BranchPrCommentKind = {
  Issue: "issue",
  Review: "review",
  ReviewReply: "review_reply",
} as const;
export type BranchPrCommentKind =
  (typeof BranchPrCommentKind)[keyof typeof BranchPrCommentKind];

export type BranchPrCommentAuthor = {
  login: string;
  displayName: string | null;
  avatarUrl: string | null;
  profileUrl: string | null;

  actorType?: GitHubActorType;
};

export type BranchPrCommentBudget = {
  maxComments: number;
  pageSize: number;
  maxBodyBytes: number;
  maxResponseBytes: number;
  providerTruncated: boolean;
  responseTruncated: boolean;
  omittedComments: number;
  bodyTruncatedCount: number;
};

export type BranchPrComment = {
  id: string;
  providerNodeId: string | null;
  providerCommentId: string | null;
  kind: BranchPrCommentKind;
  threadId: string | null;
  inReplyToId: string | null;
  path: string | null;
  line: number | null;
  resolved: boolean | null;
  author: BranchPrCommentAuthor;
  body: string;
  createdAt: string;
  updatedAt: string | null;
  providerUrl: string | null;
  stale: boolean;
  bodyTruncated: boolean;
};

export type BranchPrCommentsResponse = {
  branchId: string;

  repositoryFullName?: string;
  state: BranchCommentsState;
  failureReason?: BranchCommentsFailureReason;
  comments: BranchPrComment[];
  budget: BranchPrCommentBudget;
  providerProofedAt: string | null;
  stale: boolean;
  mixedProjection: boolean;
  prNumber: number | null;
  prUrl: string | null;
};

const BRANCH_ID_DELIMITER = "::";

export const LOCAL_REPO_SENTINEL = "local";

function safeDecodeComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function encodeBranchId(parts: {
  repoFullName: string | null;
  branchName: string;
}): string {
  const repo = encodeURIComponent(parts.repoFullName ?? LOCAL_REPO_SENTINEL);
  const branch = encodeURIComponent(parts.branchName);
  return `${repo}${BRANCH_ID_DELIMITER}${branch}`;
}

export function decodeBranchId(id: string): {
  repoFullName: string | null;
  branchName: string;
} {
  const delimiterIndex = id.indexOf(BRANCH_ID_DELIMITER);
  if (delimiterIndex === -1) {
    return { repoFullName: null, branchName: safeDecodeComponent(id) };
  }
  const repoPart = safeDecodeComponent(id.slice(0, delimiterIndex));
  const branchPart = safeDecodeComponent(
    id.slice(delimiterIndex + BRANCH_ID_DELIMITER.length)
  );
  return {
    repoFullName: repoPart === LOCAL_REPO_SENTINEL ? null : repoPart,
    branchName: branchPart,
  };
}

export function normalizeRepoFullName(fullName: string): string {
  return normalizeRepositoryFullName(fullName);
}

export const BranchProvenance = {
  Human: "human",

  Agent: "agent",

  Bot: "bot",
} as const;
export type BranchProvenance =
  (typeof BranchProvenance)[keyof typeof BranchProvenance];

const CLAUDE_WORKTREE_PATH_PATTERN = /(^|\/)\.claude\/worktrees\//i;

const AGENT_BRANCH_PATTERNS: readonly RegExp[] = [
  /^worktree-agent-/i,
  CLAUDE_WORKTREE_PATH_PATTERN,
];

const BOT_BRANCH_PATTERNS: readonly RegExp[] = [
  /^dependabot\//i,
  /^renovate\//i,
];

export function classifyBranchProvenance(
  branchName: string | null | undefined
): BranchProvenance {
  if (!branchName) {
    return BranchProvenance.Human;
  }
  if (BOT_BRANCH_PATTERNS.some((pattern) => pattern.test(branchName))) {
    return BranchProvenance.Bot;
  }
  if (AGENT_BRANCH_PATTERNS.some((pattern) => pattern.test(branchName))) {
    return BranchProvenance.Agent;
  }
  return BranchProvenance.Human;
}

export type SessionProvenance = BranchProvenance;

const CI_HARNESS = "ci";

export function classifySessionProvenance(input: {
  branchName?: string | null;
  worktreePath?: string | null;
  harness?: string | null;
}): SessionProvenance {
  const { branchName, worktreePath, harness } = input;

  if (harness?.trim().toLowerCase() === CI_HARNESS) {
    return BranchProvenance.Bot;
  }
  const byBranch = classifyBranchProvenance(branchName);
  if (byBranch === BranchProvenance.Bot) {
    return BranchProvenance.Bot;
  }

  if (byBranch === BranchProvenance.Agent) {
    return BranchProvenance.Agent;
  }
  if (worktreePath && CLAUDE_WORKTREE_PATH_PATTERN.test(worktreePath)) {
    return BranchProvenance.Agent;
  }
  return BranchProvenance.Human;
}

export function normalizeBranchParticipationKind(
  value: unknown
): BranchParticipationKind | undefined {
  if (
    value === BranchParticipationKind.Wrote ||
    value === BranchParticipationKind.Reviewed
  ) {
    return value;
  }
  return undefined;
}

export const BRANCH_CONTRIBUTOR_USER_ID_PARAM = "contributorUserId";

export const BranchSessionPresence = {
  Has: "has",
  None: "none",
} as const;
export type BranchSessionPresence =
  (typeof BranchSessionPresence)[keyof typeof BranchSessionPresence];

export const BRANCH_LOC_MIN_PARAM = "locMin";

export const BRANCH_LOC_MAX_PARAM = "locMax";
/**
 * Legacy URL/query param retained for additive client compatibility.
 * @deprecated Producers may continue sending this parameter, but branch reads
 * ignore it so canonical persisted-session membership is never filtered away.
 */
export const BRANCH_SESSION_PRESENCE_PARAM = "sessionPresence";
/**
 * ISS-10350 — legacy URL/query param, accepted and IGNORED.
 * @deprecated The evaluation instant is server-internal: every branch read
 * captures its own and threads it down, so a client-supplied clock is never
 * honored. It stays in the accepted vocabulary only so a version-skewed
 * producer that still serializes it gets its list instead of a 400.
 */
export const BRANCH_EVALUATION_NOW_PARAM = "evaluationNow";

export type BranchQueryFilters = BranchListContract.BranchListPageWindow & {
  startDate?: string;
  endDate?: string;
  /**
   * ISS-10350 — deprecated compatibility input. Producers may still send it and
   * branch reads ignore it; the evaluation instant is captured server-side per
   * operation. Retained so an older caller that still serializes this type does
   * not get its whole Branches list refused at the strict REST boundary.
   * @deprecated
   */
  evaluationNow?: string;
  repo?: string;
  owner?: string;
  status?: string;
  search?: string;

  sessionPresence?: BranchSessionPresence;

  locMin?: number;
  locMax?: number;

  userId?: string;
  teamId?: string;
  contributorUserId?: string;
  projectId?: string;
  /**
   * ISS-10386: the producer's opaque `BranchListResponse.listSnapshot`, echoed
   * unchanged on a complete-list continuation page. Never minted or read by a
   * client; omitted on a first page and by older clients.
   */
  listSnapshot?: string;

  names?: string[];
  owners?: string[];
  statuses?: string[];
  pullRequests?: BranchListContract.BranchListPullRequestPresence[];
  lastActiveRanges?: BranchListContract.BranchListLastActiveRange[];
  repositories?: string[];
  tags?: string[];

  priorities?: PriorityFilterValue[];
  sortKey?: BranchListContract.BranchListSortKey;
  sortDir?: BranchListContract.BranchListSortDirection;
};

export type BranchRow = BranchCostFields & {
  id: string;

  artifactId?: string;

  projectId?: string | null;

  projectName?: string | null;

  tags?: TagSummary[];

  tagAvailability?: BranchTagAvailability;

  tagPermissions?: BranchTagPermissions;
  branchName: string;

  baseBranch: string | null;

  repoFullName: string | null;

  owner: string | null;

  ownerIdentity?: BranchOwnerIdentity;

  collaborators?: BranchCollaborators;

  status: BranchStatus;

  priority?: Priority | null;
  prNumber: number | null;
  prTitle: string | null;

  prState: BranchPrState | null;
  prUrl: string | null;

  mergedAt?: string | null;

  multiPrWarning: boolean;
  checksStatus: ChecksStatus | null;
  checksPassed: number | null;
  checksTotal: number | null;
  reviewDecision: ReviewDecision | null;

  ahead: number | null;

  behind: number | null;

  additions: number | null;

  deletions: number | null;

  filesChanged: number | null;

  analyticsAdditions?: number | null;

  analyticsDeletions?: number | null;

  lastActivityAt: string;

  canonicalLastActiveAt?: BranchMetricResult<string>;

  canonicalActivityEvidence?: BranchActivityEvidenceProjection;

  sessionIds: readonly string[];

  dataState?: BranchDataState;

  canonicalProjection?: CanonicalBranchProjectionV1;

  customFields?: CustomFieldValueDetail[];
};

export type BranchListResponse = {
  items: BranchRow[];
  total: number;

  viewerScope: BranchViewerScope;
  hasMore?: boolean;

  lastActiveCohort?: BranchLastActiveCohort;
  /**
   * ISS-10386: opaque snapshot token from a legacy-arm producer. A
   * complete-list reader echoes it as `BranchQueryFilters.listSnapshot` on its
   * continuation pages so every page's cohort envelope carries one instant;
   * rows, ordering and counts still read at each request's own instant
   * (ISS-15005). Omitted by older producers, which leaves each page's
   * envelope on its own instant.
   */
  listSnapshot?: string;

  readSource?: ReadSource;

  pageInfo?: BranchListContract.BranchListPageInfo;

  facets?: BranchListContract.BranchListFacets;

  sessionCostUsd?: Readonly<Record<string, number>>;

  lifetimeSessionCostUsd?: Readonly<Record<string, number>>;

  sessionBranchCount?: Readonly<Record<string, number>>;
};

export type BranchActivitySegment = {
  phase: string;

  startMs: number;

  endMs: number;

  costUsd: number | null;

  inputTokens: number;

  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;

  sourceEventIds?: readonly string[];

  costEvents?: readonly BranchActivityCostEvent[];

  confidence: number;
};

export type BranchActivityCostEvent = {
  sourceEventId: string;
  occurredAtMs: number;
  costUsd: number;
};

export type BranchSession = BranchSessionBaseFields & {
  sessionId: string;
  slug: string | null;
  name: string | null;

  navigableRef?: string;

  externalSessionId?: string;
  harness: string;

  role?: BranchSessionRole;

  participation?: BranchParticipationKind;

  phaseSegments?: readonly BranchLifecyclePhaseSegment[];
  startedAt: string;
  endedAt: string | null;

  isPrimary: boolean;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  activitySegments?: BranchActivitySegment[];

  ownerUserId?: string | null;

  ownerUserName: string | null;
};

export type BranchReviewedParticipant = {
  login: string;
  avatarUrl: string | null;
  participation: typeof BranchParticipationKind.Reviewed;
  state: Exclude<ReviewDecision, typeof ReviewDecision.Dismissed>;
  submittedAt: string;
  providerReviewId: string;
  providerUrl: string | null;
  prNumber: number;
};

export type BranchLifecycleBoundary = {
  kind: BranchLifecycleBoundaryKind;
  observedAt?: string;
  evidenceId?: string;
};

export type BranchLifecyclePhaseSegment = {
  sequence: number;
  phase: BranchLifecyclePhase;
  startedAt?: string;
  endedAt?: string;
  startBoundary: BranchLifecycleBoundary;
  endBoundary?: BranchLifecycleBoundary;
  evidenceIds?: readonly string[];
};

export type BranchLifecyclePhaseCostRollup = {
  phase: BranchVisibleLifecyclePhase;

  estimatedCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  sessionCount: number;
};

export type BranchLinkedArtifact = {
  slug: string;

  artifactId?: string;

  label?: string;

  href?: string;

  evidence?: {
    kind: BranchLinkedArtifactEvidenceKind;
    linkId?: string;
  };
};

export const BranchLinkedArtifactEvidenceKind = {
  BranchNameSlug: "branch_name_slug",
  DocumentProducesBranch: "document_produces_branch",
} as const;
export type BranchLinkedArtifactEvidenceKind =
  (typeof BranchLinkedArtifactEvidenceKind)[keyof typeof BranchLinkedArtifactEvidenceKind];

export const BranchLinkedArtifactCollectionState = {
  Complete: "complete",
  Incomplete: "incomplete",
  Unavailable: "unavailable",
} as const;
export type BranchLinkedArtifactCollectionState =
  (typeof BranchLinkedArtifactCollectionState)[keyof typeof BranchLinkedArtifactCollectionState];

export const BranchLinkedArtifactCollectionProvenance = {
  BranchNameOnly: "branch_name_only",
  CloudPersisted: "cloud_persisted",
} as const;
export type BranchLinkedArtifactCollectionProvenance =
  (typeof BranchLinkedArtifactCollectionProvenance)[keyof typeof BranchLinkedArtifactCollectionProvenance];

export type BranchSelectedPullRequestDetail = BranchAssociatedPullRequest & {
  body: string | null;
  headRefOid: string | null;
  mergeCommitSha: string | null;
  changedFiles: number | null;
  additions: number | null;
  deletions: number | null;

  baseRefName?: string | null;
  authorLogin?: string | null;
};

export type BranchCommit = {
  sha: string;

  committedAt: string;

  message: string;
};

export type BranchIdleSpan = {
  startT: string;
  endT: string;
  gapMs: number;
};

export type BranchLeadTimeActivity = {
  firstActivityT: string | null;
  lastActivityT: string | null;
  idleSpans: readonly BranchIdleSpan[];
};

export type BranchPageDetail = BranchRow & {
  associatedPullRequests?: BranchAssociatedPullRequestCollection;

  selectedPullRequest?: BranchSelectedPullRequestDetail | null;

  selectedPullRequestChecks?: BranchSelectedPullRequestChecksResponse;

  pullRequestRefreshPending?: true;

  selectedPullRequestChecksProjection?: BranchViewCheckProjection;

  slug?: string | null;
  assignee?: BasicUser | null;
  createdAt?: string;
  createdBy?: BasicUser | null;
  updatedAt?: string;
  dueDate?: string | null;
  projectName?: string | null;
  parent?: ArtifactParentSummary | null;

  prBody: string | null;
  prBodyHtmlUrl: string | null;

  headSha: string | null;

  branchHeadSha?: string | null;
  mergeCommitSha: string | null;
  mergedAt: string | null;
  closedAt: string | null;

  openedAt: string | null;

  commits: BranchCommit[];
  sessions: BranchSession[];

  reviewedParticipants?: readonly BranchReviewedParticipant[];

  reviewedParticipantsTruncated?: boolean;

  lifecyclePhaseStacks?: readonly BranchLifecyclePhaseCostRollup[];
  phaseAttribution?: BranchPhaseAttributionResult;

  canonicalMetrics?: BranchDetailMetricBundle;

  canonicalMetricCycle?: BranchMetricSelectedCycle | null;

  mergedTrace: MergedTraceItem[];

  leadTime: BranchLeadTimeActivity;

  linkedPrNumbers: readonly number[];

  linkedArtifacts: readonly BranchLinkedArtifact[];

  linkedArtifactsCollection?: {
    state: BranchLinkedArtifactCollectionState;
    provenance: BranchLinkedArtifactCollectionProvenance;
  };
};

/** @deprecated Import from `@repo/api/src/types/branch-usage`. */
export type BranchUsageActorBucket = CanonicalBranchUsageActorBucket;
/** @deprecated Import from `@repo/api/src/types/branch-usage`. */
export type BranchUsageHourBucket = CanonicalBranchUsageHourBucket;
/** @deprecated Import from `@repo/api/src/types/branch-usage`. */
export type BranchUsagePhaseStack = CanonicalBranchUsagePhaseStack;
/** @deprecated Import from `@repo/api/src/types/branch-usage`. */
export type BranchUsageSummary = CanonicalBranchUsageSummary;

export const BranchBaselineScope = {
  Corpus: "corpus",

  Branch: "branch",
} as const;
export type BranchBaselineScope =
  (typeof BranchBaselineScope)[keyof typeof BranchBaselineScope];

type BranchKpiMeasurement = {
  value: number | null;

  state: BranchKpiState;
};

type BranchKpiWithoutBaseline = {
  baseline30d: null;
  deltaPct: null;

  comparisonScope?: undefined;
};

type BranchKpiWithBaseline = {
  baseline30d: number;

  deltaPct: number | null;
  comparisonScope: BranchBaselineScope;
};

export type BranchKpi = BranchKpiMeasurement &
  (BranchKpiWithoutBaseline | BranchKpiWithBaseline);

export const NO_BRANCH_KPI_BASELINE = {
  baseline30d: null,
  deltaPct: null,
} as const;

export type BranchAnalytics = {
  viewerScope: BranchViewerScope;

  canonicalMetrics?: BranchListMetricBundle;

  medianPrSize: BranchKpi;

  mergeRate: BranchKpi;

  medianTimeToMergeMs: BranchKpi;

  activePrCount: BranchKpi;

  mergedCount: BranchKpi;

  leadTimeForChangeMs: BranchKpi;

  locPerDollar: BranchKpi;

  totalSpendUsd: BranchKpi;
  /**
   * ISS-14615: the stored allocation shares (`agent_session_allocation_shares`)
   * whose recipient is a branch in the query's whole filtered cohort, summed
   * over the request's UTC spend days. Omitted by a producer that does not
   * read the cloud ledger (an older API, the Desktop local projection); the
   * card then renders the shared unavailable state.
   */
  attributedSessionCost?: SessionCostAggregate;

  activeBranchCount: BranchKpi;
  buildVsReworkSplit: {
    buildPct: number | null;
    reworkPct: number | null;
    state: BranchKpiState;
  };
};

export type BranchesPageData = {
  list: BranchListResponse;
  analytics?: BranchAnalytics;
  analyticsError?: boolean;
};

export type BranchRefreshResponse = {
  branch: BranchPageDetail | null;
  status: BranchRefreshStatus;
  reason?: BranchRefreshReason;
  retryAfterSeconds?: number;
};

/** @deprecated Import `MergedTraceItem` from `branch-trace.ts` instead. */
export type MergedTraceItem = CanonicalMergedTraceItem;

/** @deprecated Import `BranchTraceResponse` from `branch-trace.ts` instead. */
export type BranchTraceResponse = {
  branchId: CanonicalBranchTraceResponse["branchId"];
  viewerScope: CanonicalBranchTraceResponse["viewerScope"];
  items: CanonicalBranchTraceResponse["items"];
  hasMore: CanonicalBranchTraceResponse["hasMore"];
  traceState?: CanonicalBranchTraceResponse["traceState"];
};
