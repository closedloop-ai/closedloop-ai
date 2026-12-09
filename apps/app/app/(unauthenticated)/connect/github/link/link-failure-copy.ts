import type { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { GitHubAccessDenialReason as GitHubAccessDenialReasonValue } from "@repo/api/src/types/github";

export const SIGN_IN_INTACT_SENTENCE =
  "You're signed in to Closedloop — this is only about connecting GitHub.";

export const PREFLIGHT_TIMEOUT_DESCRIPTION =
  "We couldn't start the GitHub connection. Try again.";

export const PendingLeg = {
  GitHub: "github",
  ServerSync: "server_sync",
} as const;
export type PendingLeg = (typeof PendingLeg)[keyof typeof PendingLeg];

export const REQUEST_UNANSWERED_DESCRIPTION: Record<PendingLeg, string> = {
  [PendingLeg.GitHub]: `${SIGN_IN_INTACT_SENTENCE} We stopped waiting for GitHub to answer. Try again.`,
  [PendingLeg.ServerSync]: `${SIGN_IN_INTACT_SENTENCE} GitHub authorized the connection — we stopped waiting for Closedloop to finish saving it. Try again.`,
};

export const GENERIC_FAILURE_DESCRIPTION = `${SIGN_IN_INTACT_SENTENCE} Something interrupted the GitHub connection. Try again.`;

export const RESUME_CLAIM_FAILURE_DESCRIPTION = `${SIGN_IN_INTACT_SENTENCE} Your GitHub account is linked, but connecting the installed app didn't finish. Try again.`;

export const STILL_CONNECTING_DESCRIPTION: Record<PendingLeg, string> = {
  [PendingLeg.GitHub]:
    "This is taking longer than usual. We're still waiting for GitHub to authorize the connection.",
  [PendingLeg.ServerSync]:
    "This is taking longer than usual. GitHub authorized the connection — we're still saving it.",
};

export const LINK_FAILURE_DESCRIPTION: Record<
  GitHubAccessDenialReason,
  string
> = {
  [GitHubAccessDenialReasonValue.NotConnected]: `${SIGN_IN_INTACT_SENTENCE} GitHub reports no linked account for you. Try connecting again.`,
  [GitHubAccessDenialReasonValue.InsufficientScope]: `${SIGN_IN_INTACT_SENTENCE} Your GitHub grant doesn't include repository access. Approve repository access when GitHub asks, then try again.`,
  [GitHubAccessDenialReasonValue.Revoked]: `${SIGN_IN_INTACT_SENTENCE} Your GitHub authorization is no longer valid. Try connecting again.`,
  [GitHubAccessDenialReasonValue.OrgRestricted]: `${SIGN_IN_INTACT_SENTENCE} Your GitHub organization restricts this app. Ask a GitHub org owner to approve it.`,
  [GitHubAccessDenialReasonValue.NoInstallation]: `${SIGN_IN_INTACT_SENTENCE} The Closedloop GitHub App isn't installed for this organization yet.`,
  [GitHubAccessDenialReasonValue.RateLimited]: `${SIGN_IN_INTACT_SENTENCE} GitHub is rate-limiting requests right now. Try again in a few minutes.`,
  [GitHubAccessDenialReasonValue.BudgetDeferred]: `${SIGN_IN_INTACT_SENTENCE} GitHub reads are paused right now. Try again in a few minutes.`,
  [GitHubAccessDenialReasonValue.Unavailable]: `${SIGN_IN_INTACT_SENTENCE} GitHub or the credential service is unreachable. Try again in a moment.`,
  [GitHubAccessDenialReasonValue.Contention]: `${SIGN_IN_INTACT_SENTENCE} Another sync is using this GitHub connection. Try again in a moment.`,
};

export const LINK_THREW_DESCRIPTION: Record<PendingLeg, string> = {
  [PendingLeg.GitHub]: `${SIGN_IN_INTACT_SENTENCE} We couldn't start the GitHub authorization. Try again.`,
  [PendingLeg.ServerSync]: `${SIGN_IN_INTACT_SENTENCE} GitHub authorized the connection — finishing it in Closedloop didn't complete. Try again.`,
};

export const ClerkLinkErrorCode = {
  IdentificationDeletionFailed: "identification_deletion_failed",
} as const;
export type ClerkLinkErrorCode =
  (typeof ClerkLinkErrorCode)[keyof typeof ClerkLinkErrorCode];

export const CLERK_LINK_ERROR_DESCRIPTION: Record<ClerkLinkErrorCode, string> =
  {
    [ClerkLinkErrorCode.IdentificationDeletionFailed]: `${SIGN_IN_INTACT_SENTENCE} We couldn't clear your previous GitHub link. Try again.`,
  };

export const REVERIFICATION_CANCELLED_DESCRIPTION = `${SIGN_IN_INTACT_SENTENCE} Verification was dismissed, so GitHub wasn't connected. Try again to finish.`;
