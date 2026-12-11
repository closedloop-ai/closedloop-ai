import type { ChecksStatus, ReviewDecision } from "./branch-checks";
import type { GitHubPRState } from "./github";
import type { GitHubActorType } from "./github-actor";
import type {
  RepositoryDefaultAuthority,
  RepositoryDefaultProvenance,
  RepositoryDefaultUnavailableObservation,
} from "./repository-default-identity";

export const GitHubDataChannel = {
  LocalGit: "local_git",
  DesktopGh: "desktop_gh",
  GitHubApp: "github_app",
  PersistedProjection: "persisted_projection",
} as const;
export type GitHubDataChannel =
  (typeof GitHubDataChannel)[keyof typeof GitHubDataChannel];

export const GitHubReadModelSource = {
  Local: "local",
  Provider: "provider",
  Cloud: "cloud",
} as const;
export type GitHubReadModelSource =
  (typeof GitHubReadModelSource)[keyof typeof GitHubReadModelSource];

export const GitHubProviderBudgetState = {
  Available: "available",
  Low: "low",
  Unknown: "unknown",
} as const;
export type GitHubProviderBudgetState =
  (typeof GitHubProviderBudgetState)[keyof typeof GitHubProviderBudgetState];

export const GitHubFetchCredentialType = {
  GitHubApp: "github_app",
  UserOAuth: "user_oauth",
  Unauthenticated: "unauthenticated",
  DesktopSync: "desktop_sync",
  Unknown: "unknown",
} as const;
export type GitHubFetchCredentialType =
  (typeof GitHubFetchCredentialType)[keyof typeof GitHubFetchCredentialType];

export const GitHubFetchMechanism = {
  Graphql: "graphql",
  Rest: "rest",
  Webhook: "webhook",
  Backfill: "backfill",
  DesktopSync: "desktop_sync",
  Unknown: "unknown",
} as const;
export type GitHubFetchMechanism =
  (typeof GitHubFetchMechanism)[keyof typeof GitHubFetchMechanism];

export const GitHubFetchTrigger = {
  Webhook: "webhook",
  Backfill: "backfill",
  UserAction: "user_action",
  Retry: "retry",
  SurfaceOpen: "surface_open",
  DesktopSync: "desktop_sync",
  Unknown: "unknown",
} as const;
export type GitHubFetchTrigger =
  (typeof GitHubFetchTrigger)[keyof typeof GitHubFetchTrigger];

export const GitHubSyncResultReason = {
  Success: "success",
  NoActiveRepository: "no_active_repository",
  NoCredential: "no_credential",
  CredentialRevoked: "credential_revoked",
  CredentialExpired: "credential_expired",
  CredentialDecryptionFailed: "credential_decryption_failed",
  CredentialInsufficientScope: "credential_insufficient_scope",
  CrossUserDenied: "cross_user_denied",
  NoEligibleSessionReference: "no_eligible_session_reference",
  ProviderUnavailable: "provider_unavailable",
  Unsupported: "unsupported",
  Unknown: "unknown",
} as const;
export type GitHubSyncResultReason =
  (typeof GitHubSyncResultReason)[keyof typeof GitHubSyncResultReason];

export type GitHubRateLimitBudget = {
  cost: number | null;
  remaining: number | null;
  resetAt: string | null;
  state: GitHubProviderBudgetState;
};

export type GitHubBundledPullRequestsObservation = {
  page: number;
  itemCount: number;
  rateLimit: GitHubRateLimitBudget;
};

export type GitHubBundledPullRequestsObserver = (
  observation: GitHubBundledPullRequestsObservation
) => void;

export const GitHubBundledPullRequestsStopReason = {
  Complete: "complete",
  TargetFound: "target_found",
  PageLimit: "page_limit",
  ItemLimit: "item_limit",
  BudgetLow: "budget_low",
  ProviderRateLimit: "provider_rate_limit",
  WatermarkReached: "watermark_reached",
} as const;
export type GitHubBundledPullRequestsStopReason =
  (typeof GitHubBundledPullRequestsStopReason)[keyof typeof GitHubBundledPullRequestsStopReason];

export type GitHubReadModelPageInfo = {
  hasNextPage: boolean;
  endCursor: string | null;
};

export type GitHubBundledPullRequestsPageOptions = {
  pageSize?: number;
  after?: string | null;
  maxPages?: number;
  maxItems?: number;
  targetNumbers?: readonly number[];
  stopAtUpdatedAt?: string | null;
  includeStatusCheckRollup?: boolean;
};

export type GitHubReadModelPullRequest = {
  githubId: string;
  number: number;
  title: string;
  htmlUrl: string;
  headBranch: string;
  baseBranch: string;
  headSha: string | null;
  baseSha?: string;
  targetMergeability?: string | null;
  state: GitHubPRState;
  isDraft: boolean;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  reviewDecision: ReviewDecision | null;
  checksStatus: ChecksStatus | null;
  statusCheckRollup: string | null;
  openedAt: string | null;
  closedAt: string | null;
  mergedAt: string | null;
  mergeCommitSha: string | null;
  updatedAt: string | null;
  author: string | null;
  authorProviderUserId?: string | null;
  authorActorType?: GitHubActorType | null;
  source: GitHubReadModelSource;
  headRepository?: RepositoryDefaultAuthority;
  headRepositoryUnavailable?: RepositoryDefaultUnavailableObservation;
};

export type GitHubRepositoryDefaultObservationContext = Omit<
  RepositoryDefaultProvenance,
  "source"
>;

export type GitHubBundledPullRequestsResult = {
  pullRequests: GitHubReadModelPullRequest[];
  rateLimit: GitHubRateLimitBudget;
  pageInfo?: GitHubReadModelPageInfo;
  hasMore?: boolean;
  truncated?: boolean;
  nextCursor?: string | null;
  fetchedPages?: number;
  stopReason?: GitHubBundledPullRequestsStopReason;
  targetNumbers?: number[];
  missingTargetNumbers?: number[];
};

export type GitHubMergedPredicateInput = {
  connected: boolean;
  githubState?: GitHubPRState | null;
  localState?: GitHubPRState | null;
};
