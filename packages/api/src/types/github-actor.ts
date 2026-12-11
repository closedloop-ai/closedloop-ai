import { z } from "zod";

export const GitHubActorType = {
  User: "User",
  Bot: "Bot",
  Organization: "Organization",
  Mannequin: "Mannequin",
  EnterpriseUserAccount: "EnterpriseUserAccount",
  Unknown: "unknown",
} as const;
export type GitHubActorType =
  (typeof GitHubActorType)[keyof typeof GitHubActorType];

export const githubActorTypeValidator = z.enum(GitHubActorType);

const knownGitHubActorTypeValidator = z.enum({
  User: GitHubActorType.User,
  Bot: GitHubActorType.Bot,
  Organization: GitHubActorType.Organization,
  Mannequin: GitHubActorType.Mannequin,
  EnterpriseUserAccount: GitHubActorType.EnterpriseUserAccount,
});

const githubProviderUserIdValidator = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

export function normalizeGitHubActorType(
  value: unknown
): GitHubActorType | undefined {
  if (value === undefined) {
    return undefined;
  }

  const parsed = knownGitHubActorTypeValidator.safeParse(value);
  return parsed.success ? parsed.data : GitHubActorType.Unknown;
}

export function normalizeGitHubProviderUserId(
  value: unknown
): string | undefined {
  const parsed = githubProviderUserIdValidator.safeParse(value);
  return parsed.success ? String(parsed.data) : undefined;
}
