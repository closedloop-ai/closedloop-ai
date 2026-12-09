export const GITHUB_SHADOW_CLERK_PREFIX = "github-shadow:" as const;

export const GITHUB_GHOST_AUTHOR_PREFIX = "ghost:" as const;

export function githubShadowClerkId(
  organizationId: string,
  providerUserId: string
): string {
  return `${GITHUB_SHADOW_CLERK_PREFIX}${organizationId}:${providerUserId}`;
}

export function isGitHubShadowClerkId(clerkId: string): boolean {
  return clerkId.startsWith(GITHUB_SHADOW_CLERK_PREFIX);
}
