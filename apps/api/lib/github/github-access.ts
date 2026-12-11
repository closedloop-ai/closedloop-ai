import {
  GitHubAccessDenialReason,
  type GitHubCredentialKind,
} from "@repo/api/src/types/github";
import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "@repo/github";
import { classifyGitHubProviderError } from "@repo/github/provider-error-classification";
import type { Octokit } from "@repo/github/user-token-auth";
import { z } from "zod";

export const GitHubAccessIntent = {
  ReadAsUser: "read-as-user",
  WriteAsUser: "write-as-user",
  Manage: "manage",
} as const;
export type GitHubAccessIntent =
  (typeof GitHubAccessIntent)[keyof typeof GitHubAccessIntent];

export type GitHubActingAs =
  | { githubUserId: string; login: string }
  | { installationId: string };

export type GitHubClient = {
  octokit: Octokit;
  kind: GitHubCredentialKind;
  actingAs: GitHubActingAs;
  rateLimitTier: number | null;
};

export type GitHubAccessError = {
  reason: GitHubAccessDenialReason;
  retryAfterSeconds?: number | null;
};

export const GitHubCapabilityTtlMs = {
  Positive: 15 * 60 * 1000,
  Negative: 5 * 60 * 1000,
} as const;
export type GitHubCapabilityTtlMs =
  (typeof GitHubCapabilityTtlMs)[keyof typeof GitHubCapabilityTtlMs];

export const GITHUB_SYNC_REPO_VERDICT_TTL_MS = 6 * 60 * 60 * 1000;

export const GitHubSyncHealthState = {
  Healthy: "healthy",
  Backoff: "backoff",
  Unhealthy: "unhealthy",
} as const;
export type GitHubSyncHealthState =
  (typeof GitHubSyncHealthState)[keyof typeof GitHubSyncHealthState];

const httpStatusErrorSchema = z.object({ status: z.number() });

export function extractGitHubHttpStatus(error: unknown): number | undefined {
  const parsed = httpStatusErrorSchema.safeParse(error);
  return parsed.success ? parsed.data.status : undefined;
}

export function mapInstallationAcquisitionFailure(
  failure: Exclude<
    GitHubProviderResult<unknown>,
    { status: typeof GitHubProviderResultStatus.Success }
  >
): GitHubAccessError {
  if (failure.status === GitHubProviderResultStatus.ProviderRateLimit) {
    return {
      reason: GitHubAccessDenialReason.RateLimited,
      retryAfterSeconds: failure.retryAfterSeconds,
    };
  }
  return { reason: GitHubAccessDenialReason.Unavailable };
}

export function mapGitHubReadFailureToDenial(
  error: unknown,
  nowMs: number
): GitHubAccessError {
  const status = extractGitHubHttpStatus(error);
  if (status === 401) {
    return { reason: GitHubAccessDenialReason.Revoked };
  }
  const classification = classifyGitHubProviderError(error, nowMs);
  if (classification.status === GitHubProviderResultStatus.ProviderRateLimit) {
    return {
      reason: GitHubAccessDenialReason.RateLimited,
      retryAfterSeconds: classification.retryAfterSeconds,
    };
  }
  if (status === 403 || status === 404) {
    return { reason: GitHubAccessDenialReason.NoInstallation };
  }
  return { reason: GitHubAccessDenialReason.Unavailable };
}
