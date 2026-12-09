import {
  type GitHubIntegrationStatus,
  GitHubOAuthRequiredReason,
} from "@repo/api/src/types/github";
import { resolveGitHubDataConnected } from "@repo/api/src/types/github-data-connected";

export const GitHubConnectAction = {
  SignUp: "sign_up",
  Connect: "connect",
  Reconnect: "reconnect",
} as const;
export type GitHubConnectAction =
  (typeof GitHubConnectAction)[keyof typeof GitHubConnectAction];

export type GitHubConnectPromptAction = Exclude<
  GitHubConnectAction,
  typeof GitHubConnectAction.SignUp
>;

export function resolveGitHubGateConnected({
  status,
  authenticated,
  authSettled = true,
}: {
  status: GitHubIntegrationStatus | null | undefined;
  authenticated: boolean;
  authSettled?: boolean;
}): boolean | undefined {
  if (!authSettled) {
    return;
  }
  if (!authenticated) {
    return false;
  }
  return resolveGitHubDataConnected(status);
}

export function resolveGitHubConnectAction({
  status,
  authenticated,
}: {
  status: GitHubIntegrationStatus | null | undefined;
  authenticated: boolean;
}): GitHubConnectAction | null {
  if (!authenticated) {
    return GitHubConnectAction.SignUp;
  }
  if (resolveGitHubDataConnected(status) !== false) {
    return null;
  }
  const reasons = status?.githubDataConnection?.oauthRequiredReasons;
  if (reasons && hasGitHubUserGrantRecoveryReason(reasons)) {
    return GitHubConnectAction.Reconnect;
  }
  return GitHubConnectAction.Connect;
}

export function resolveGitHubConnectPromptAction(
  action: GitHubConnectAction | null
): GitHubConnectPromptAction {
  return action === GitHubConnectAction.Reconnect
    ? GitHubConnectAction.Reconnect
    : GitHubConnectAction.Connect;
}

export function hasGitHubUserGrantRecoveryReason(
  reasons: readonly GitHubOAuthRequiredReason[]
): boolean {
  return reasons.some(
    (reason) =>
      reason === GitHubOAuthRequiredReason.CredentialExpired ||
      reason === GitHubOAuthRequiredReason.CredentialRevoked ||
      reason === GitHubOAuthRequiredReason.CredentialInsufficientScope ||
      reason === GitHubOAuthRequiredReason.ReconsentRequired
  );
}

export function isLegacyGitHubInstallationStatus(
  status: GitHubIntegrationStatus | null | undefined
): boolean {
  return (
    status?.connected !== undefined &&
    status.githubDataConnection?.connected === undefined
  );
}
