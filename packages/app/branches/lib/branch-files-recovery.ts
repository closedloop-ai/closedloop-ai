import {
  BranchSelectedPullRequestAcquisitionUnavailableReason,
  type BranchSelectedPullRequestFilesResponse,
  type BranchSelectedPullRequestReadAvailability,
  BranchSelectedPullRequestUnavailableSource,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { SelectedPullRequestEvidenceUnavailableReason } from "@repo/api/src/types/selected-pull-request-evidence";

export const BranchFilesRecoveryAction = {
  Connect: "connect",
  Reconnect: "reconnect",
  Retry: "retry",
  Refresh: "refresh",
  OpenPullRequest: "open-pull-request",
  None: "none",
} as const;
export type BranchFilesRecoveryAction =
  (typeof BranchFilesRecoveryAction)[keyof typeof BranchFilesRecoveryAction];

type Recovery = { message: string; action: BranchFilesRecoveryAction };
type Unavailable = Extract<
  BranchSelectedPullRequestFilesResponse,
  { status: typeof BranchSelectedPullRequestReadAvailability.Unavailable }
>;

const CONNECT: Recovery = {
  message: "Connect GitHub to load changed files.",
  action: BranchFilesRecoveryAction.Connect,
};
const RECONNECT: Recovery = {
  message: "Reconnect GitHub to restore access to changed files.",
  action: BranchFilesRecoveryAction.Reconnect,
};
const SCOPE: Recovery = {
  message: "Reconnect GitHub to grant repository access.",
  action: BranchFilesRecoveryAction.Reconnect,
};
const RATE_LIMIT: Recovery = {
  message: "GitHub is rate limiting requests. Try again later.",
  action: BranchFilesRecoveryAction.Retry,
};
const BUDGET: Recovery = {
  message: "The read budget is temporarily exhausted. Try again later.",
  action: BranchFilesRecoveryAction.Retry,
};
const PROVIDER: Recovery = {
  message: "GitHub is temporarily unavailable. Try again.",
  action: BranchFilesRecoveryAction.Retry,
};
const REVISION: Recovery = {
  message:
    "The selected revision is unavailable. Refresh the branch details and try again.",
  action: BranchFilesRecoveryAction.Refresh,
};

const ACCESS_RECOVERY: Record<GitHubAccessDenialReason, Recovery> = {
  [GitHubAccessDenialReason.NotConnected]: CONNECT,
  [GitHubAccessDenialReason.InsufficientScope]: SCOPE,
  [GitHubAccessDenialReason.Revoked]: RECONNECT,
  [GitHubAccessDenialReason.OrgRestricted]: {
    message: "Ask an owner to approve Closedloop for this organization.",
    action: BranchFilesRecoveryAction.None,
  },
  [GitHubAccessDenialReason.NoInstallation]: {
    message: "Ask a repository administrator to grant access.",
    action: BranchFilesRecoveryAction.None,
  },
  [GitHubAccessDenialReason.RateLimited]: RATE_LIMIT,
  [GitHubAccessDenialReason.BudgetDeferred]: BUDGET,
  [GitHubAccessDenialReason.Unavailable]: PROVIDER,
  [GitHubAccessDenialReason.Contention]: {
    message: "Another GitHub request is in progress. Try again shortly.",
    action: BranchFilesRecoveryAction.Retry,
  },
};

const EVIDENCE_RECOVERY: Record<
  SelectedPullRequestEvidenceUnavailableReason,
  Recovery
> = {
  [SelectedPullRequestEvidenceUnavailableReason.CredentialInsufficientScope]:
    SCOPE,
  [SelectedPullRequestEvidenceUnavailableReason.CredentialUnauthorized]:
    RECONNECT,
  [SelectedPullRequestEvidenceUnavailableReason.MalformedRequest]: {
    message:
      "The changed-files request could not be processed. Refresh the branch details and try again.",
    action: BranchFilesRecoveryAction.Refresh,
  },
  [SelectedPullRequestEvidenceUnavailableReason.MalformedResponse]: {
    message: "GitHub returned an unreadable response. Try again.",
    action: BranchFilesRecoveryAction.Retry,
  },
  [SelectedPullRequestEvidenceUnavailableReason.MissingImmutableRevision]:
    REVISION,
  [SelectedPullRequestEvidenceUnavailableReason.ProviderFailure]: PROVIDER,
  [SelectedPullRequestEvidenceUnavailableReason.ProviderRateLimited]:
    RATE_LIMIT,
  [SelectedPullRequestEvidenceUnavailableReason.ProviderTimedOut]: {
    message: "GitHub took too long to respond. Try again.",
    action: BranchFilesRecoveryAction.Retry,
  },
  [SelectedPullRequestEvidenceUnavailableReason.ProviderUnavailable]: PROVIDER,
  [SelectedPullRequestEvidenceUnavailableReason.PullRequestMissingOrInaccessible]:
    {
      message:
        "This pull request is missing or inaccessible. Check your access on GitHub.",
      action: BranchFilesRecoveryAction.OpenPullRequest,
    },
  [SelectedPullRequestEvidenceUnavailableReason.SelectedRevisionMissingOrInaccessible]:
    REVISION,
  [SelectedPullRequestEvidenceUnavailableReason.StaleRevision]: REVISION,
};

export function branchFilesRecovery(
  response: Unavailable | undefined,
  pullRequestNumber: number
): Recovery {
  const fallback: Recovery = {
    message: `File evidence is unavailable for pull request #${pullRequestNumber}.`,
    action: BranchFilesRecoveryAction.Retry,
  };
  if (!response) {
    return fallback;
  }
  switch (response.source) {
    case BranchSelectedPullRequestUnavailableSource.Access:
      return Object.hasOwn(ACCESS_RECOVERY, response.reason)
        ? ACCESS_RECOVERY[response.reason]
        : fallback;
    case BranchSelectedPullRequestUnavailableSource.Evidence:
      return Object.hasOwn(EVIDENCE_RECOVERY, response.reason)
        ? EVIDENCE_RECOVERY[response.reason]
        : fallback;
    case BranchSelectedPullRequestUnavailableSource.Acquisition:
      return response.reason ===
        BranchSelectedPullRequestAcquisitionUnavailableReason.BudgetExhausted
        ? BUDGET
        : fallback;
    default:
      return fallback;
  }
}
