import {
  type GitHubRepository as SharedGitHubRepository,
  GitHubRepositorySource as SharedGitHubRepositorySource,
} from "@closedloop-ai/loops-api/github";
import type { ChecksStatus, ReviewDecision } from "./branch-checks.js";
import {
  GitHubPRState as SharedGitHubPRState,
  StatusCheckRollupFailureReason as SharedStatusCheckRollupFailureReason,
  type StatusCheckRollupState as SharedStatusCheckRollupState,
} from "./github-status.js";
import type {
  RepositoryDefaultAuthority,
  RepositoryDefaultUnavailableObservation,
} from "./repository-default-identity.js";

export type ConnectGitHubAccountInfo = {
  accountId: string;
  accountLogin: string;
};

export type ConnectGitHubResponse =
  | { connected: true; backfill?: { status: GitHubBackfillStatus } }
  | {
      connected: false;
      status: "requires_confirmation";
      priorAccount: ConnectGitHubAccountInfo;
      newAccount: ConnectGitHubAccountInfo;
      newInstallationId: string;
    };

export const GitHubInstallationStatus = {
  PendingClaim: "PENDING_CLAIM",
  Active: "ACTIVE",
  Suspended: "SUSPENDED",
  Uninstalled: "UNINSTALLED",
} as const;
export type GitHubInstallationStatus =
  (typeof GitHubInstallationStatus)[keyof typeof GitHubInstallationStatus];

export type GitHubInstallationInfo = {
  id: string;
  installationId: string;
  accountLogin: string;
  accountType: string;
  status: GitHubInstallationStatus;
  repositorySelection: string | null;
  repositoryCount: number;
  claimedAt: string | null;
  createdAt: string;
};

export const GitHubDataConnectionSource = {
  GitHubApp: "github_app",
  UserOAuth: "user_oauth",
} as const;
export type GitHubDataConnectionSource =
  (typeof GitHubDataConnectionSource)[keyof typeof GitHubDataConnectionSource];

export const GitHubOAuthRequiredReason = {
  NoAppInstallation: "no_app_installation",
  NoUserGrant: "no_user_grant",
  CredentialExpired: "credential_expired",
  CredentialRevoked: "credential_revoked",
  CredentialInsufficientScope: "credential_insufficient_scope",
  ReconsentRequired: "reconsent_required",
} as const;
export type GitHubOAuthRequiredReason =
  (typeof GitHubOAuthRequiredReason)[keyof typeof GitHubOAuthRequiredReason];

export type GitHubDataConnectionStatus = {
  connected: boolean;
  sources: GitHubDataConnectionSource[];
  oauthRequiredReasons: GitHubOAuthRequiredReason[];
};

type GitHubDataConnectionCarrier = {
  githubDataConnection?: GitHubDataConnectionStatus;
};

export type GitHubIntegrationStatus =
  | ({
      connected: true;
      installation: GitHubInstallationInfo;
    } & GitHubDataConnectionCarrier)
  | ({
      connected: false;
    } & GitHubDataConnectionCarrier);

export type DisconnectGitHubResponse = {
  disconnected: true;
};

export type ConfirmDifferentAccountResetResponse = {
  confirmed: true;
};

export const GitHubBackfillStatus = {
  Completed: "completed",
  DryRunCompleted: "dry_run_completed",
  NotStarted: "not_started",
  OwnerApprovalRequired: "owner_approval_required",
  Running: "running",
  Degraded: "degraded",
} as const;
export type GitHubBackfillStatus =
  (typeof GitHubBackfillStatus)[keyof typeof GitHubBackfillStatus];

export const GitHubBackfillMode = {
  DryRun: "dry_run",
  Apply: "apply",
} as const;
export type GitHubBackfillMode =
  (typeof GitHubBackfillMode)[keyof typeof GitHubBackfillMode];

export type GitHubBackfillSummary = {
  status: GitHubBackfillStatus;
  repositoryCount: number;
  branchCount: number;
  pullRequestCount: number;
  branchProjectionChangeCount: number;
  pullRequestProjectionChangeCount: number;
  lifecycleAtomProjectionChangeCount?: number;
  branchLastActivityProjectionChangeCount?: number;
  reviewDecisionProjectionChangeCount: number;
  checkProjectionChangeCount: number;
  issueCommentProjectionChangeCount: number;
  reviewCommentProjectionChangeCount: number;
  reviewThreadProjectionChangeCount: number;
  reviewProjectionChangeCount: number;
  statusCheckProjectionChangeCount: number;
  skippedBranchCount: number;
  dryRun: boolean;
  ownerApprovalRequired: boolean;
  failures: string[];
};

export type GitHubBackfillResponse = {
  summary: GitHubBackfillSummary;
};

export type GitHubRepository = SharedGitHubRepository & {
  repositoryDefaultAuthority?: RepositoryDefaultAuthority;
};

export type GetRepositoriesResponse = GitHubRepository[];

export type GitHubBranch = {
  name: string;
  committedDate: string;
  isDefault: boolean;
};

export type GetBranchesResponse = {
  branches: GitHubBranch[];
  hasMore?: boolean;
  truncated?: boolean;
};

export const GitHubPRState = SharedGitHubPRState;
export type GitHubPRState = (typeof GitHubPRState)[keyof typeof GitHubPRState];

export const GITHUB_PR_STATE_LABELS: Record<GitHubPRState, string> = {
  [GitHubPRState.Open]: "Open",
  [GitHubPRState.Merged]: "Merged",
  [GitHubPRState.Closed]: "Closed",
};

export type GitHubPullRequestSummary = {
  githubId: string;
  number: number;
  title: string;
  htmlUrl: string;
  headBranch: string;
  baseBranch: string;
  headSha: string | null;
  state: GitHubPRState;
  isDraft: boolean;
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
  closedAt: string | null;
  mergedAt: string | null;
  mergeCommitSha: string | null;
  updatedAt: string;
  author: string;
  checksStatus?: ChecksStatus | null;
  reviewDecision?: ReviewDecision | null;
  headRepository?: RepositoryDefaultAuthority;
  headRepositoryUnavailable?: RepositoryDefaultUnavailableObservation;
  gitHubHeadBranch?: string;
};

export const GitHubRepositorySource = SharedGitHubRepositorySource;
export type GitHubRepositorySource =
  (typeof GitHubRepositorySource)[keyof typeof GitHubRepositorySource];

export const StatusCheckRollupFailureReason =
  SharedStatusCheckRollupFailureReason;
export type StatusCheckRollupFailureReason =
  (typeof StatusCheckRollupFailureReason)[keyof typeof StatusCheckRollupFailureReason];

export type StatusCheckRollupState = SharedStatusCheckRollupState;

export type PublicRepository = {
  id: string;
  url: string;
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  lastPushedAt: string | null;
};

export type CreatePublicRepositoryInput = {
  url: string;
};

export type PublicRepositoryResponse = PublicRepository;

export type DeletePublicRepositoryResponse = {
  deleted: true;
};

export const GitHubCredentialKind = {
  OauthUser: "oauth_user",
  GithubAppUser: "github_app_user",
  Installation: "installation",
  None: "none",
} as const;
export type GitHubCredentialKind =
  (typeof GitHubCredentialKind)[keyof typeof GitHubCredentialKind];

export const GitHubAccessDenialReason = {
  NotConnected: "not_connected",
  InsufficientScope: "insufficient_scope",
  Revoked: "revoked",
  OrgRestricted: "org_restricted",
  NoInstallation: "no_installation",
  RateLimited: "rate_limited",
  BudgetDeferred: "budget_deferred",
  Unavailable: "unavailable",
  Contention: "contention",
} as const;
export type GitHubAccessDenialReason =
  (typeof GitHubAccessDenialReason)[keyof typeof GitHubAccessDenialReason];

export type GitHubClerkLinkSyncResponse = {
  linked: boolean;
  reason?: GitHubAccessDenialReason;
};

export type GitHubBackfillAcceptedResponse = {
  accepted: true;
  status: GitHubBackfillStatus;
};

export const GitHubBackfillRetryErrorCode = {
  Deferred: "GITHUB_BACKFILL_RETRY_DEFERRED",
} as const;
export type GitHubBackfillRetryErrorCode =
  (typeof GitHubBackfillRetryErrorCode)[keyof typeof GitHubBackfillRetryErrorCode];

export type GitHubClerkLinkClientFailureResponse = {
  recorded: boolean;
};

export const GitHubClerkLinkClientFailureStage = {
  HandoffNoRedirect: "handoff_no_redirect",
  ReauthorizeNoConsentUrl: "reauthorize_no_consent_url",
  SyncNoReason: "sync_no_reason",
  SignUpHandoffRefused: "signup_handoff_refused",
  ReverificationCancelled: "reverification_cancelled",
  Threw: "threw",
} as const;
export type GitHubClerkLinkClientFailureStage =
  (typeof GitHubClerkLinkClientFailureStage)[keyof typeof GitHubClerkLinkClientFailureStage];

export type GitHubClerkLinkClientFailureReport = {
  stage: GitHubClerkLinkClientFailureStage;
  clerkErrorCode?: string;
  apiErrorCode?: string;
  apiErrorStatus?: number;
};
