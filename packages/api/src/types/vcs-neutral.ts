import {
  ChecksStatus as GitHubChecksStatus,
  ReviewDecision as GitHubReviewDecision,
} from "./branch-checks.js";
import { GitHubInstallationStatus } from "./github.js";
import { GitHubPRState } from "./github-status.js";
import { VcsProviderKind as VcsProviderKindLeaf } from "./vcs-provider-kind.js";

export const VcsProviderKind = VcsProviderKindLeaf;
export type VcsProviderKind = VcsProviderKindLeaf;

export const ChangeRequestState = {
  Open: "OPEN",
  Merged: "MERGED",
  Closed: "CLOSED",
  Locked: "LOCKED",
} as const;
export type ChangeRequestState =
  (typeof ChangeRequestState)[keyof typeof ChangeRequestState];

export const VcsCheckStatus = {
  Unknown: "UNKNOWN",
  Pending: "PENDING",
  Passing: "PASSING",
  Failing: "FAILING",
} as const;
export type VcsCheckStatus =
  (typeof VcsCheckStatus)[keyof typeof VcsCheckStatus];

export const VcsReviewDecision = {
  Approved: "APPROVED",
  ChangesRequested: "CHANGES_REQUESTED",
  Commented: "COMMENTED",
  Dismissed: "DISMISSED",
} as const;
export type VcsReviewDecision =
  (typeof VcsReviewDecision)[keyof typeof VcsReviewDecision];

export const VcsConnectionStatus = {
  PendingClaim: "PENDING_CLAIM",
  Active: "ACTIVE",
  Suspended: "SUSPENDED",
  Uninstalled: "UNINSTALLED",
} as const;
export type VcsConnectionStatus =
  (typeof VcsConnectionStatus)[keyof typeof VcsConnectionStatus];

export function changeRequestStateFromGitHub(
  state: GitHubPRState
): ChangeRequestState {
  switch (state) {
    case GitHubPRState.Open:
      return ChangeRequestState.Open;
    case GitHubPRState.Merged:
      return ChangeRequestState.Merged;
    case GitHubPRState.Closed:
      return ChangeRequestState.Closed;
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

export function changeRequestStateToGitHub(
  state: ChangeRequestState
): GitHubPRState {
  switch (state) {
    case ChangeRequestState.Open:
      return GitHubPRState.Open;
    case ChangeRequestState.Merged:
      return GitHubPRState.Merged;
    case ChangeRequestState.Closed:
      return GitHubPRState.Closed;
    case ChangeRequestState.Locked:
      return GitHubPRState.Closed;
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

export function vcsCheckStatusFromGitHub(
  status: GitHubChecksStatus
): VcsCheckStatus {
  switch (status) {
    case GitHubChecksStatus.Unknown:
      return VcsCheckStatus.Unknown;
    case GitHubChecksStatus.Pending:
      return VcsCheckStatus.Pending;
    case GitHubChecksStatus.Passing:
      return VcsCheckStatus.Passing;
    case GitHubChecksStatus.Failing:
      return VcsCheckStatus.Failing;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function vcsCheckStatusToGitHub(
  status: VcsCheckStatus
): GitHubChecksStatus {
  switch (status) {
    case VcsCheckStatus.Unknown:
      return GitHubChecksStatus.Unknown;
    case VcsCheckStatus.Pending:
      return GitHubChecksStatus.Pending;
    case VcsCheckStatus.Passing:
      return GitHubChecksStatus.Passing;
    case VcsCheckStatus.Failing:
      return GitHubChecksStatus.Failing;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function vcsReviewDecisionFromGitHub(
  decision: GitHubReviewDecision
): VcsReviewDecision {
  switch (decision) {
    case GitHubReviewDecision.Approved:
      return VcsReviewDecision.Approved;
    case GitHubReviewDecision.ChangesRequested:
      return VcsReviewDecision.ChangesRequested;
    case GitHubReviewDecision.Commented:
      return VcsReviewDecision.Commented;
    case GitHubReviewDecision.Dismissed:
      return VcsReviewDecision.Dismissed;
    default: {
      const _exhaustive: never = decision;
      return _exhaustive;
    }
  }
}

export function vcsReviewDecisionToGitHub(
  decision: VcsReviewDecision
): GitHubReviewDecision {
  switch (decision) {
    case VcsReviewDecision.Approved:
      return GitHubReviewDecision.Approved;
    case VcsReviewDecision.ChangesRequested:
      return GitHubReviewDecision.ChangesRequested;
    case VcsReviewDecision.Commented:
      return GitHubReviewDecision.Commented;
    case VcsReviewDecision.Dismissed:
      return GitHubReviewDecision.Dismissed;
    default: {
      const _exhaustive: never = decision;
      return _exhaustive;
    }
  }
}

export function vcsConnectionStatusFromGitHub(
  status: GitHubInstallationStatus
): VcsConnectionStatus {
  switch (status) {
    case GitHubInstallationStatus.PendingClaim:
      return VcsConnectionStatus.PendingClaim;
    case GitHubInstallationStatus.Active:
      return VcsConnectionStatus.Active;
    case GitHubInstallationStatus.Suspended:
      return VcsConnectionStatus.Suspended;
    case GitHubInstallationStatus.Uninstalled:
      return VcsConnectionStatus.Uninstalled;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function vcsConnectionStatusToGitHub(
  status: VcsConnectionStatus
): GitHubInstallationStatus {
  switch (status) {
    case VcsConnectionStatus.PendingClaim:
      return GitHubInstallationStatus.PendingClaim;
    case VcsConnectionStatus.Active:
      return GitHubInstallationStatus.Active;
    case VcsConnectionStatus.Suspended:
      return GitHubInstallationStatus.Suspended;
    case VcsConnectionStatus.Uninstalled:
      return GitHubInstallationStatus.Uninstalled;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}
