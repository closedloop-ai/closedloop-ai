import { isGitHubAppFetchMechanism } from "@/lib/github-fetch-provenance";

export type PullRequestProviderAuthorityRow = {
  fetchMechanism: string | null;
  githubId: string | null;
};

export function isProviderAuthoritativePullRequest(
  row: PullRequestProviderAuthorityRow | null | undefined
): boolean {
  if (!row) {
    return false;
  }
  return row.githubId != null || isGitHubAppFetchMechanism(row.fetchMechanism);
}
