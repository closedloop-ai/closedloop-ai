import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github";
import { classifyGitHubProviderError } from "@repo/github/provider-error-classification";
import { log } from "@repo/observability/log";
import {
  extractGitHubHttpStatus,
  GITHUB_SYNC_REPO_VERDICT_TTL_MS,
  GitHubSyncHealthState,
} from "@/lib/github/github-access";
import { saveCapabilityVerdict } from "@/lib/github/github-capability-store";
import {
  normalizeGitHubName,
  storedGitHubCredentialKind,
} from "@/lib/github/github-connection-credential";

export type GitHubObservedRateLimit = {
  limit?: number | null;
  cost: number;
  remaining: number;
  resetAt: string | null;
};

export const GitHubSyncRepoAccessOutcome = {
  Ok: "ok",
  NoAccess: "no_access",
} as const;
export type GitHubSyncRepoAccessOutcome =
  (typeof GitHubSyncRepoAccessOutcome)[keyof typeof GitHubSyncRepoAccessOutcome];

export const GITHUB_SYNC_DEFAULT_BACKOFF_MS = 15 * 60 * 1000;

const POOL_OBSERVATION_LOG_PREFIX = "[github/sync-pool-observations]";

export type PoolCredentialRef = {
  id: string;
  organizationId: string;
  scopes: string[];
};

export async function observePoolRequestFailure(
  connection: PoolCredentialRef,
  error: unknown
): Promise<void> {
  const status = extractGitHubHttpStatus(error);
  const observedAt = new Date();
  if (status === 401) {
    await backOffPoolConnection(connection, observedAt, {
      backoffMs: GITHUB_SYNC_DEFAULT_BACKOFF_MS,
    });
    log.warn(`${POOL_OBSERVATION_LOG_PREFIX} Clerk-sourced token rejected`, {
      organizationId: connection.organizationId,
      githubUserConnectionId: connection.id,
    });
    return;
  }
  const classification = classifyGitHubProviderError(
    error,
    observedAt.getTime()
  );
  if (classification.status !== GitHubProviderResultStatus.ProviderRateLimit) {
    return;
  }
  const backoffMs =
    classification.retryAfterSeconds === null
      ? GITHUB_SYNC_DEFAULT_BACKOFF_MS
      : classification.retryAfterSeconds * 1000;
  await backOffPoolConnection(connection, observedAt, { backoffMs });
}

async function backOffPoolConnection(
  connection: PoolCredentialRef,
  observedAt: Date,
  options: { backoffMs: number }
): Promise<void> {
  await withDb((db) =>
    db.gitHubUserConnection.updateMany({
      where: {
        id: connection.id,
        organizationId: connection.organizationId,
        revokedAt: null,
      },
      data: {
        healthState: GitHubSyncHealthState.Backoff,
        backoffUntil: new Date(observedAt.getTime() + options.backoffMs),
      },
    })
  );
}

export async function recordPoolRateLimit(
  connection: PoolCredentialRef,
  observed: GitHubObservedRateLimit
): Promise<void> {
  const resetAt = observed.resetAt ? new Date(observed.resetAt) : null;
  const observedLimit = observed.limit ?? undefined;
  const healthReset = {
    healthState: GitHubSyncHealthState.Healthy,
    backoffUntil: null,
  };
  const rowGuard = {
    id: connection.id,
    organizationId: connection.organizationId,
    revokedAt: null,
  };
  await withDb(async (db) => {
    if (!resetAt) {
      await db.gitHubUserConnection.updateMany({
        where: rowGuard,
        data: { ...healthReset, windowSpend: { increment: observed.cost } },
      });
      return;
    }
    const advanced = await db.gitHubUserConnection.updateMany({
      where: {
        ...rowGuard,
        OR: [{ observedResetAt: null }, { observedResetAt: { lt: resetAt } }],
      },
      data: {
        ...healthReset,
        observedLimit,
        observedRemaining: observed.remaining,
        observedResetAt: resetAt,
        windowSpend: observed.cost,
      },
    });
    if (advanced.count > 0) {
      return;
    }
    const merged = await db.gitHubUserConnection.updateMany({
      where: {
        ...rowGuard,
        observedResetAt: resetAt,
        observedRemaining: { gt: observed.remaining },
      },
      data: {
        ...healthReset,
        observedLimit,
        observedRemaining: observed.remaining,
        windowSpend: { increment: observed.cost },
      },
    });
    if (merged.count > 0) {
      return;
    }
    await db.gitHubUserConnection.updateMany({
      where: { ...rowGuard, observedResetAt: resetAt },
      data: { ...healthReset, windowSpend: { increment: observed.cost } },
    });
  });
}

export async function recordPoolRepoAccess(
  connection: PoolCredentialRef,
  target: { owner: string; repo: string },
  outcome: GitHubSyncRepoAccessOutcome
): Promise<void> {
  const checkedAt = new Date();
  await withDb((db) =>
    saveCapabilityVerdict(db, {
      organizationId: connection.organizationId,
      githubUserConnectionId: connection.id,
      targetOwner: target.owner,
      normalizedTargetOwner: normalizeGitHubName(target.owner),
      targetRepo: normalizeGitHubName(target.repo),
      credentialKind: storedGitHubCredentialKind(connection.scopes),
      denialReason:
        outcome === GitHubSyncRepoAccessOutcome.NoAccess
          ? GitHubAccessDenialReason.NoInstallation
          : null,
      installationId: null,
      checkedAt,
      expiresAt: new Date(
        checkedAt.getTime() + GITHUB_SYNC_REPO_VERDICT_TTL_MS
      ),
    })
  );
}
