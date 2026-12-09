import { GitHubCredentialKind } from "@repo/api/src/types/github";

export type GitHubCapabilityRecord = {
  credentialKind: string;
  denialReason: string | null;
  installationId: string | null;
  checkedAt: Date;
  expiresAt: Date;
};

export const LAST_USED_AT_SAMPLE_INTERVAL_MS = 5 * 60 * 1000;

export const GITHUB_REPO_SCOPE = "repo";

export function meetsGitHubRepoScopeFloor(scopes: readonly string[]): boolean {
  return scopes.length === 0 || scopes.includes(GITHUB_REPO_SCOPE);
}

export function normalizeGitHubName(segment: string): string {
  return segment.toLowerCase();
}

export function storedGitHubCredentialKind(
  scopes: readonly string[]
): GitHubCredentialKind {
  return scopes.length > 0
    ? GitHubCredentialKind.OauthUser
    : GitHubCredentialKind.GithubAppUser;
}
