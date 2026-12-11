import type { GitHubIntegrationStatus } from "./github.ts";

export function resolveGitHubDataConnected(
  status: GitHubIntegrationStatus | null | undefined
): boolean | undefined {
  if (status?.githubDataConnection?.connected !== undefined) {
    return status.githubDataConnection.connected;
  }
  return status?.connected;
}
