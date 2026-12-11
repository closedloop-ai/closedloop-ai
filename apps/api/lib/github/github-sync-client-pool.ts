import {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import {
  type Result as DomainResult,
  Result,
} from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { log } from "@repo/observability/log";
import {
  type GitHubAccessError,
  type GitHubClient,
  GitHubSyncHealthState,
  mapInstallationAcquisitionFailure,
} from "@/lib/github/github-access";
import {
  activeRepoVerdictWhere,
  type GitHubRepoVerdictRow,
  hasActiveNoAccessVerdict,
} from "@/lib/github/github-capability-store";
import {
  meetsGitHubRepoScopeFloor,
  storedGitHubCredentialKind,
} from "@/lib/github/github-connection-credential";
import {
  type GitHubObservedRateLimit,
  type GitHubSyncRepoAccessOutcome,
  observePoolRequestFailure,
  recordPoolRateLimit,
  recordPoolRepoAccess,
} from "@/lib/github/github-sync-pool-observations";
import { acquireGitHubUserToken } from "@/lib/github/github-user-credential";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { findCoveringInstallation } from "@/lib/github/installation-repository-lookup";

export type GetGitHubSyncClientInput = {
  organizationId: string;
  target: { owner: string; repo: string };
};

export type GetGitHubSyncClientOptions = {
  now?: Date;
  fetch?: typeof fetch;
};

export type GitHubSyncClient = GitHubClient & {
  credentialOwnerId: string | null;
  recordRateLimit(observed: GitHubObservedRateLimit): Promise<void>;
  recordRepoAccess(outcome: GitHubSyncRepoAccessOutcome): Promise<void>;
};

export const GITHUB_SYNC_RESERVE_FLOOR_RATIO = 0.5;
export const GITHUB_SYNC_WINDOW_SPEND_CAP = 1000;

const DEFAULT_GRAPHQL_POINT_LIMIT = 5000;

const POOL_LOG_PREFIX = "[github/sync-client-pool]";

export async function getGitHubSyncClient(
  input: GetGitHubSyncClientInput,
  options: GetGitHubSyncClientOptions = {}
): Promise<DomainResult<GitHubSyncClient, GitHubAccessError>> {
  const now = options.now ?? new Date();
  const installationResult = await resolveCoveringInstallation(input);
  if (installationResult) {
    return installationResult;
  }
  return await drawFromPool(input, options, now);
}

async function resolveCoveringInstallation(
  input: GetGitHubSyncClientInput
): Promise<DomainResult<GitHubSyncClient, GitHubAccessError> | null> {
  const covering = await findCoveringInstallation(
    input.organizationId,
    `${input.target.owner}/${input.target.repo}`
  );
  if (!covering) {
    return null;
  }
  const acquired = await acquireInstallationClient(covering.installationId);
  if (acquired.status !== GitHubProviderResultStatus.Success) {
    return Result.err(mapInstallationAcquisitionFailure(acquired));
  }
  return Result.ok({
    octokit: acquired.value,
    kind: GitHubCredentialKind.Installation,
    actingAs: { installationId: covering.installationId },
    credentialOwnerId: null,
    rateLimitTier: null,
    recordRateLimit: () => Promise.resolve(),
    recordRepoAccess: () => Promise.resolve(),
  });
}

type PoolConnectionRow = {
  id: string;
  organizationId: string;
  userId: string;
  githubUserId: string;
  login: string;
  scopes: string[];
  rateLimitTier: number | null;
  observedLimit: number | null;
  observedRemaining: number | null;
  observedResetAt: Date | null;
  windowSpend: number;
  backoffUntil: Date | null;
  healthState: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  capabilities: GitHubRepoVerdictRow[];
};

const PoolExclusion = {
  Budget: "budget",
  InsufficientScope: "insufficient_scope",
  NoAccess: "no_access",
  Unhealthy: "unhealthy",
} as const;
type PoolExclusion = (typeof PoolExclusion)[keyof typeof PoolExclusion];

async function drawFromPool(
  input: GetGitHubSyncClientInput,
  options: GetGitHubSyncClientOptions,
  now: Date
): Promise<DomainResult<GitHubSyncClient, GitHubAccessError>> {
  const connections = await readPoolConnections(input, now);
  if (connections.length === 0) {
    return Result.err({ reason: GitHubAccessDenialReason.NotConnected });
  }

  const exclusions: PoolExclusion[] = [];
  const candidates: PoolConnectionRow[] = [];
  for (const connection of connections) {
    const exclusion = classifyPoolExclusion(connection, now);
    if (exclusion) {
      exclusions.push(exclusion);
    } else {
      candidates.push(connection);
    }
  }
  if (candidates.length === 0) {
    return Result.err({ reason: mapPoolExhaustion(exclusions) });
  }

  sortPoolCandidates(candidates, now);
  const passedOver: GitHubAccessDenialReason[] = [];
  let contended = false;
  for (const candidate of candidates) {
    const attempt = await buildPoolClient(candidate, input, options, now);
    if (attempt.ok) {
      return Result.ok(attempt.client);
    }
    if (attempt.denial) {
      passedOver.push(attempt.denial);
    } else {
      contended = true;
    }
  }
  return Result.err({ reason: mapPassedOverDenials(passedOver, contended) });
}

function mapPassedOverDenials(
  denials: GitHubAccessDenialReason[],
  contended: boolean
): GitHubAccessDenialReason {
  if (contended) {
    return GitHubAccessDenialReason.Contention;
  }
  if (denials.includes(GitHubAccessDenialReason.Unavailable)) {
    return GitHubAccessDenialReason.Unavailable;
  }
  return GitHubAccessDenialReason.NotConnected;
}

async function readPoolConnections(
  input: GetGitHubSyncClientInput,
  now: Date
): Promise<PoolConnectionRow[]> {
  return await withDb((db) =>
    db.gitHubUserConnection.findMany({
      where: { organizationId: input.organizationId },
      select: {
        id: true,
        organizationId: true,
        userId: true,
        githubUserId: true,
        login: true,
        scopes: true,
        rateLimitTier: true,
        observedLimit: true,
        observedRemaining: true,
        observedResetAt: true,
        windowSpend: true,
        backoffUntil: true,
        healthState: true,
        lastUsedAt: true,
        revokedAt: true,
        capabilities: {
          where: activeRepoVerdictWhere(input.target, now),
          select: {
            credentialKind: true,
            denialReason: true,
            checkedAt: true,
            expiresAt: true,
          },
        },
      },
    })
  );
}

function classifyPoolExclusion(
  connection: PoolConnectionRow,
  now: Date
): PoolExclusion | null {
  if (connection.revokedAt !== null) {
    return PoolExclusion.Unhealthy;
  }
  if (connection.healthState === GitHubSyncHealthState.Unhealthy) {
    return PoolExclusion.Unhealthy;
  }
  if (!meetsGitHubRepoScopeFloor(connection.scopes)) {
    return PoolExclusion.InsufficientScope;
  }
  if (hasActiveNoAccessVerdict(connection.capabilities, connection.scopes)) {
    return PoolExclusion.NoAccess;
  }
  if (
    connection.backoffUntil &&
    connection.backoffUntil.getTime() > now.getTime()
  ) {
    return PoolExclusion.Budget;
  }
  const windowPassed =
    connection.observedResetAt !== null &&
    connection.observedResetAt.getTime() <= now.getTime();
  if (windowPassed) {
    return null;
  }
  if (connection.windowSpend >= GITHUB_SYNC_WINDOW_SPEND_CAP) {
    return PoolExclusion.Budget;
  }
  if (connection.observedRemaining !== null) {
    const limit = connection.observedLimit ?? DEFAULT_GRAPHQL_POINT_LIMIT;
    if (
      connection.observedRemaining <
      limit * GITHUB_SYNC_RESERVE_FLOOR_RATIO
    ) {
      return PoolExclusion.Budget;
    }
  }
  return null;
}

function mapPoolExhaustion(
  exclusions: PoolExclusion[]
): GitHubAccessDenialReason {
  if (exclusions.includes(PoolExclusion.Budget)) {
    return GitHubAccessDenialReason.BudgetDeferred;
  }
  if (exclusions.includes(PoolExclusion.Unhealthy)) {
    return GitHubAccessDenialReason.Revoked;
  }
  if (exclusions.includes(PoolExclusion.InsufficientScope)) {
    return GitHubAccessDenialReason.InsufficientScope;
  }
  return GitHubAccessDenialReason.NoInstallation;
}

function sortPoolCandidates(candidates: PoolConnectionRow[], now: Date): void {
  candidates.sort((a, b) => {
    const knownAccess = poolKnownAccessRank(a) - poolKnownAccessRank(b);
    if (knownAccess !== 0) {
      return knownAccess;
    }
    const remaining =
      poolEffectiveRemaining(b, now) - poolEffectiveRemaining(a, now);
    if (remaining !== 0) {
      return remaining;
    }
    return poolLastUsedRank(a) - poolLastUsedRank(b);
  });
}

function poolKnownAccessRank(connection: PoolConnectionRow): number {
  const knownAccess = matchingCapabilities(connection).some(
    (row) => row.denialReason === null
  );
  return knownAccess ? 0 : 1;
}

function matchingCapabilities(
  connection: PoolConnectionRow
): PoolConnectionRow["capabilities"] {
  const kind = storedGitHubCredentialKind(connection.scopes);
  return connection.capabilities.filter((row) => row.credentialKind === kind);
}

function poolEffectiveRemaining(
  connection: PoolConnectionRow,
  now: Date
): number {
  const limit = connection.observedLimit ?? DEFAULT_GRAPHQL_POINT_LIMIT;
  const windowPassed =
    connection.observedResetAt !== null &&
    connection.observedResetAt.getTime() <= now.getTime();
  if (connection.observedRemaining === null || windowPassed) {
    return limit;
  }
  return connection.observedRemaining;
}

function poolLastUsedRank(connection: PoolConnectionRow): number {
  return connection.lastUsedAt ? connection.lastUsedAt.getTime() : 0;
}

type PoolDrawAttempt =
  | { ok: true; client: GitHubSyncClient }
  | { ok: false; denial: GitHubAccessDenialReason | null };

async function buildPoolClient(
  connection: PoolConnectionRow,
  input: GetGitHubSyncClientInput,
  options: GetGitHubSyncClientOptions,
  now: Date
): Promise<PoolDrawAttempt> {
  const acquired = await acquireGitHubUserToken({
    organizationId: connection.organizationId,
    userId: connection.userId,
    now,
  });
  if (!acquired.ok) {
    return { ok: false, denial: acquired.denial };
  }
  const token = acquired.token;

  const claimed = await withDb((db) =>
    db.gitHubUserConnection.updateMany({
      where: {
        id: connection.id,
        organizationId: connection.organizationId,
        lastUsedAt: connection.lastUsedAt,
      },
      data: { lastUsedAt: now },
    })
  );
  if (claimed.count === 0) {
    return { ok: false, denial: null };
  }

  const octokit = getUserTokenOctokit(token, { fetch: options.fetch });
  octokit.hook.error("request", async (error) => {
    try {
      await observePoolRequestFailure(connection, error);
    } catch {
      log.warn(`${POOL_LOG_PREFIX} failed to record request failure`, {
        organizationId: connection.organizationId,
      });
    }
    throw error;
  });

  return {
    ok: true,
    client: {
      octokit,
      kind: storedGitHubCredentialKind(connection.scopes),
      actingAs: {
        githubUserId: connection.githubUserId,
        login: connection.login,
      },
      credentialOwnerId: connection.userId,
      rateLimitTier: connection.rateLimitTier,
      recordRateLimit: (rateLimit) =>
        recordPoolRateLimit(connection, rateLimit),
      recordRepoAccess: (outcome) =>
        recordPoolRepoAccess(connection, input.target, outcome),
    },
  };
}
