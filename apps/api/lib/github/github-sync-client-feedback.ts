import type { GitHubBundledPullRequestsObservation } from "@repo/api/src/types/github-read-model";
import { GitHubProviderResultStatus } from "@repo/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { GitHubSyncClient } from "@/lib/github/github-sync-client-pool";
import { GitHubSyncRepoAccessOutcome } from "@/lib/github/github-sync-pool-observations";

type SyncClientFeedbackContext = {
  logPrefix: string;
  organizationId: string;
  repositoryFullName: string;
};

export async function recordSyncClientRateLimits(
  client: GitHubSyncClient,
  observations: readonly GitHubBundledPullRequestsObservation[],
  context: SyncClientFeedbackContext
): Promise<void> {
  try {
    for (const observation of observations) {
      const { cost, remaining, resetAt } = observation.rateLimit;
      if (typeof cost === "number" && typeof remaining === "number") {
        await client.recordRateLimit({ cost, remaining, resetAt });
      }
    }
  } catch (error) {
    log.warn(`${context.logPrefix} failed to record the observed rate limit`, {
      organizationId: context.organizationId,
      repositoryFullName: context.repositoryFullName,
      error: parseError(error),
    });
  }
}

export async function recordSyncClientRepoReached(
  client: GitHubSyncClient,
  context: SyncClientFeedbackContext
): Promise<void> {
  try {
    await client.recordRepoAccess(GitHubSyncRepoAccessOutcome.Ok);
  } catch (error) {
    log.warn(`${context.logPrefix} failed to record repo access`, {
      organizationId: context.organizationId,
      repositoryFullName: context.repositoryFullName,
      error: parseError(error),
    });
  }
}

export async function recordSyncClientNoAccessIfRepoDenied(
  client: GitHubSyncClient,
  status: GitHubProviderResultStatus,
  context: SyncClientFeedbackContext
): Promise<void> {
  const denied =
    status === GitHubProviderResultStatus.ProviderRepoForbidden ||
    status === GitHubProviderResultStatus.ProviderRepoNotFound;
  if (!denied) {
    return;
  }
  try {
    await client.recordRepoAccess(GitHubSyncRepoAccessOutcome.NoAccess);
  } catch (error) {
    log.warn(`${context.logPrefix} failed to record repo no-access`, {
      organizationId: context.organizationId,
      repositoryFullName: context.repositoryFullName,
      error: parseError(error),
    });
  }
}
