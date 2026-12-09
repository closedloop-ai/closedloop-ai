import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { GitHubOrgReconcileSummary } from "@/app/cron/reconcile-pull-requests/service";
import { githubPullRequestReconcilerService } from "@/app/cron/reconcile-pull-requests/service";
import {
  markOrgRepoSyncBootstrapStale,
  reconcileOrgRepoSyncStatesBestEffort,
} from "@/lib/github/github-repo-sync-state";
import {
  clearPendingVerificationBackoff,
  verifyObservedRepositories,
} from "@/lib/github/observed-repository-verifier";
import {
  claimOrganizationRun,
  type OrganizationRunClaim,
  type OrganizationRunGateDefinition,
  releaseOrganizationRun,
} from "@/lib/organization-run-gate";

const LOG_PREFIX = "[github/post-connect-sync]";

export const POST_CONNECT_REPO_LIMIT = 5;

const POST_CONNECT_SYNC_GATE_SETTINGS_KEY = "githubPostConnectSyncGate";

export const POST_CONNECT_SYNC_LEASE_MS = 5 * 60 * 1000;
const POST_CONNECT_SYNC_COOLDOWN_MS = 60 * 1000;

const POST_CONNECT_SYNC_GATE: OrganizationRunGateDefinition = {
  settingsKey: POST_CONNECT_SYNC_GATE_SETTINGS_KEY,
  lockName: "github-post-connect-sync",
  leaseMs: POST_CONNECT_SYNC_LEASE_MS,
  cooldownMs: POST_CONNECT_SYNC_COOLDOWN_MS,
  writeSubject: "GitHub post-connect sync settings write",
};

export type PostConnectObservedSyncSummary = GitHubOrgReconcileSummary & {
  claimed: boolean;
  failed: boolean;
  repositoriesAttempted: number;
  repositoriesVerified: number;
  repositoriesDenied: number;
  repositoriesDeferred: number;
};

export async function runPostConnectObservedSync(input: {
  organizationId: string;
  now?: Date;
}): Promise<PostConnectObservedSyncSummary> {
  const now = input.now ?? new Date();
  const claim = await claimGateOrNull(input.organizationId, now);
  if (!claim?.claimed) {
    return emptyPostConnectSummary();
  }
  try {
    const summary = await runPostConnectObservedSyncAfterClaim(
      input.organizationId,
      now
    );
    log.info(`${LOG_PREFIX} post-connect sync completed`, {
      organizationId: input.organizationId,
      ...summary,
    });
    return summary;
  } catch (error) {
    logSyncFailure(input.organizationId, error);
    return { ...emptyPostConnectSummary(), claimed: true, failed: true };
  } finally {
    await releaseBestEffort(input.organizationId);
  }
}

async function claimGateOrNull(
  organizationId: string,
  now: Date
): Promise<OrganizationRunClaim | null> {
  try {
    return await claimOrganizationRun(organizationId, POST_CONNECT_SYNC_GATE, {
      now,
    });
  } catch (error) {
    logSyncFailure(organizationId, error);
    return null;
  }
}

function logSyncFailure(organizationId: string, error: unknown): void {
  log.error(`${LOG_PREFIX} post-connect sync failed`, {
    organizationId,
    error: parseError(error),
  });
}

async function runPostConnectObservedSyncAfterClaim(
  organizationId: string,
  now: Date
): Promise<PostConnectObservedSyncSummary> {
  await clearVerificationBackoffBestEffort(organizationId);
  const verification = await verifyObservedRepositories(
    { organizationId },
    { now }
  );
  if (verification.verified > 0) {
    await markOrgRepoSyncBootstrapStale(organizationId);
  }
  await reconcileOrgRepoSyncStatesBestEffort(organizationId, { now });
  const sweep = await githubPullRequestReconcilerService.runForOrganization(
    organizationId,
    { limit: POST_CONNECT_REPO_LIMIT, now }
  );
  return {
    ...sweep,
    claimed: true,
    failed: false,
    repositoriesAttempted: verification.attempted,
    repositoriesVerified: verification.verified,
    repositoriesDenied: verification.denied,
    repositoriesDeferred: verification.deferred,
  };
}

async function clearVerificationBackoffBestEffort(
  organizationId: string
): Promise<void> {
  try {
    await clearPendingVerificationBackoff(organizationId);
  } catch (error) {
    log.warn(`${LOG_PREFIX} failed to clear the verification backoff`, {
      organizationId,
      error: parseError(error),
    });
  }
}

async function releaseBestEffort(organizationId: string): Promise<void> {
  try {
    await releaseOrganizationRun(organizationId, POST_CONNECT_SYNC_GATE);
  } catch (error) {
    log.warn(`${LOG_PREFIX} failed to release the post-connect sync gate`, {
      organizationId,
      error: parseError(error),
    });
  }
}

function emptyPostConnectSummary(): PostConnectObservedSyncSummary {
  return {
    claimed: false,
    failed: false,
    repositoriesAttempted: 0,
    repositoriesVerified: 0,
    repositoriesDenied: 0,
    repositoriesDeferred: 0,
    reposSelected: 0,
    reposSwept: 0,
    reposDeferredBudget: 0,
    reposDeferredContention: 0,
    reposReclassified: 0,
    reposFailed: 0,
    reposRemaining: null,
    pullRequestsWritten: 0,
  };
}
