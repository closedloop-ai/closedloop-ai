import { withDb } from "@repo/database";
import type { Octokit } from "@repo/github/user-token-auth";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import {
  BranchOwnerLoginSeedError,
  seedBranchOwnersForLogin,
} from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { getPrismaErrorCode } from "@/lib/db-utils";
import {
  GitHubCapabilityTtlMs,
  GitHubSyncHealthState,
} from "@/lib/github/github-access";
import type { GitHubCapabilityRecord } from "@/lib/github/github-connection-credential";
import { LAST_USED_AT_SAMPLE_INTERVAL_MS } from "@/lib/github/github-connection-credential";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";

export type ClerkRegistryConnection = {
  connectionId: string;
  githubUserId: string;
  login: string;
  rateLimitTier: number | null;
  capabilities: GitHubCapabilityRecord[];
};

export type SyncClerkRegistryInput = {
  organizationId: string;
  userId: string;
  scopes: string[];
  octokit: Octokit;
  now: Date;
  capabilityScope?: {
    normalizedTargetOwner: string;
    normalizedTargetRepo: string | null;
  };
  recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
};

export type ClerkRegistrySyncResult = {
  githubUserId: string;
  login: string;
  connection: ClerkRegistryConnection | null;
};

const REGISTRY_LOG_PREFIX = "[github/clerk-registry]";

export async function syncClerkRegistryConnection(
  input: SyncClerkRegistryInput
): Promise<ClerkRegistrySyncResult | null> {
  const existing = await readRegistryConnection(input);
  if (existing) {
    const identity = await refreshRegistryConnection(input, existing);
    return {
      githubUserId: identity.githubUserId,
      login: identity.login,
      connection: {
        connectionId: existing.id,
        githubUserId: identity.githubUserId,
        login: identity.login,
        rateLimitTier: existing.rateLimitTier,
        capabilities: identity.rebound ? [] : existing.capabilities,
      },
    };
  }

  const identity = await readGitHubIdentity(input);
  if (!identity) {
    return null;
  }
  const created = await createRegistryConnection(input, identity);
  return {
    githubUserId: identity.githubUserId,
    login: identity.login,
    connection: created,
  };
}

type RegistryRow = {
  id: string;
  githubUserId: string;
  login: string;
  rateLimitTier: number | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  capabilities: GitHubCapabilityRecord[];
};

type RefreshedIdentity = {
  githubUserId: string;
  login: string;
  rebound: boolean;
};

async function readRegistryConnection(
  input: SyncClerkRegistryInput
): Promise<RegistryRow | null> {
  const where = {
    organizationId_userId: {
      organizationId: input.organizationId,
      userId: input.userId,
    },
  };
  const capabilityScope = input.capabilityScope;
  if (!capabilityScope) {
    const row = await withDb((db) =>
      db.gitHubUserConnection.findUnique({
        where,
        select: REGISTRY_SELECT,
      })
    );
    return row ? { ...row, capabilities: [] } : null;
  }
  return await withDb((db) =>
    db.gitHubUserConnection.findUnique({
      where,
      select: {
        ...REGISTRY_SELECT,
        capabilities: {
          where: {
            normalizedTargetOwner: capabilityScope.normalizedTargetOwner,
            targetRepo: capabilityScope.normalizedTargetRepo,
            expiresAt: { gt: input.now },
            checkedAt: {
              gt: new Date(
                input.now.getTime() - GitHubCapabilityTtlMs.Positive
              ),
            },
          },
          select: {
            credentialKind: true,
            denialReason: true,
            installationId: true,
            checkedAt: true,
            expiresAt: true,
          },
        },
      },
    })
  );
}

const REGISTRY_SELECT = {
  id: true,
  githubUserId: true,
  login: true,
  rateLimitTier: true,
  lastUsedAt: true,
  revokedAt: true,
} as const;

async function refreshRegistryConnection(
  input: SyncClerkRegistryInput,
  row: RegistryRow
): Promise<RefreshedIdentity> {
  const unchanged: RefreshedIdentity = {
    githubUserId: row.githubUserId,
    login: row.login,
    rebound: false,
  };
  const isFresh =
    row.revokedAt === null &&
    row.lastUsedAt !== null &&
    input.now.getTime() - row.lastUsedAt.getTime() <
      LAST_USED_AT_SAMPLE_INTERVAL_MS;
  if (isFresh) {
    return unchanged;
  }
  const observed = await readGitHubIdentity(input);
  const rebound =
    observed !== null && observed.githubUserId !== row.githubUserId;
  const identity = observed ?? unchanged;
  const recorder = registryWriteRecorder(input);
  try {
    await withDb.tx(async (tx) => {
      await tx.gitHubUserConnection.updateMany({
        where: {
          id: row.id,
          organizationId: input.organizationId,
          userId: input.userId,
        },
        data: {
          scopes: input.scopes,
          ...(rebound
            ? {
                githubUserId: identity.githubUserId,
                login: identity.login,
                normalizedLogin: identity.login.toLowerCase(),
              }
            : {}),
          ...(row.revokedAt === null
            ? {}
            : { revokedAt: null, healthState: GitHubSyncHealthState.Healthy }),
          lastUsedAt: input.now,
        },
      });
      if (rebound) {
        await tx.gitHubAccessCapability.deleteMany({
          where: {
            githubUserConnectionId: row.id,
            organizationId: input.organizationId,
          },
        });
      }
      await recorder.record?.(tx, { changed: true });
    });
  } catch (error) {
    recorder.rethrowIfItFailed(error);
    log.warn(`${REGISTRY_LOG_PREFIX} failed to refresh registry row`, {
      organizationId: input.organizationId,
      userId: input.userId,
    });
    return unchanged;
  }
  if (rebound) {
    scheduleBranchOwnerSeedForLogin(input, identity.login);
  }
  return {
    githubUserId: identity.githubUserId,
    login: identity.login,
    rebound,
  };
}

async function createRegistryConnection(
  input: SyncClerkRegistryInput,
  identity: { githubUserId: string; login: string }
): Promise<ClerkRegistryConnection | null> {
  const recorder = registryWriteRecorder(input);
  try {
    const created = await writeRecorded(
      recorder.record,
      () =>
        withDb((db) =>
          db.gitHubUserConnection.create({
            data: {
              organizationId: input.organizationId,
              userId: input.userId,
              githubUserId: identity.githubUserId,
              login: identity.login,
              normalizedLogin: identity.login.toLowerCase(),
              scopes: input.scopes,
              lastUsedAt: input.now,
            },
            select: { id: true, rateLimitTier: true },
          })
        ),
      () => ({ changed: true })
    );
    scheduleBranchOwnerSeedForLogin(input, identity.login);
    return {
      connectionId: created.id,
      githubUserId: identity.githubUserId,
      login: identity.login,
      rateLimitTier: created.rateLimitTier,
      capabilities: [],
    };
  } catch (error) {
    recorder.rethrowIfItFailed(error);
    if (getPrismaErrorCode(error) !== "P2002") {
      log.warn(`${REGISTRY_LOG_PREFIX} failed to create registry row`, {
        organizationId: input.organizationId,
        userId: input.userId,
      });
      return null;
    }
    const winner = await readRegistryConnection(input);
    if (!winner) {
      log.warn(`${REGISTRY_LOG_PREFIX} GitHub account already registered`, {
        organizationId: input.organizationId,
        userId: input.userId,
      });
      return null;
    }
    return {
      connectionId: winner.id,
      githubUserId: winner.githubUserId,
      login: winner.login,
      rateLimitTier: winner.rateLimitTier,
      capabilities: winner.capabilities,
    };
  }
}

function scheduleBranchOwnerSeedForLogin(
  input: SyncClerkRegistryInput,
  login: string
): void {
  waitUntil(
    seedBranchOwnersForLogin(input.organizationId, login).then(
      () => undefined,
      (error: unknown) => {
        log.warn(`${REGISTRY_LOG_PREFIX} failed to seed branch owners`, {
          status: "warn",
          organizationId: input.organizationId,
          userId: input.userId,
          error: parseError(error),
          ...(error instanceof BranchOwnerLoginSeedError
            ? {
                pagesCommitted: error.pagesCommitted,
                stampedBeforeFailure: error.stamped,
              }
            : {}),
        });
      }
    )
  );
}

async function readGitHubIdentity(
  input: SyncClerkRegistryInput
): Promise<{ githubUserId: string; login: string } | null> {
  try {
    const { data } = await input.octokit.rest.users.getAuthenticated();
    return { githubUserId: String(data.id), login: data.login };
  } catch {
    log.warn(`${REGISTRY_LOG_PREFIX} failed to read GitHub identity`, {
      organizationId: input.organizationId,
      userId: input.userId,
    });
    return null;
  }
}

export async function markClerkRegistryUnlinked(input: {
  organizationId: string;
  userId: string;
  now: Date;
  recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
}): Promise<void> {
  const recorder = registryWriteRecorder(input);
  try {
    await withDb.tx(async (tx) => {
      const row = await tx.gitHubUserConnection.findUnique({
        where: {
          organizationId_userId: {
            organizationId: input.organizationId,
            userId: input.userId,
          },
        },
        select: { id: true },
      });
      if (!row) {
        await recorder.record?.(tx, { changed: false });
        return;
      }
      const revoked = await tx.gitHubUserConnection.updateMany({
        where: {
          id: row.id,
          organizationId: input.organizationId,
          revokedAt: null,
          OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: input.now } }],
        },
        data: {
          revokedAt: input.now,
          healthState: GitHubSyncHealthState.Unhealthy,
        },
      });
      if (revoked.count === 0) {
        await recorder.record?.(tx, { changed: false });
        return;
      }
      await tx.gitHubAccessCapability.deleteMany({
        where: {
          githubUserConnectionId: row.id,
          organizationId: input.organizationId,
        },
      });
      await recorder.record?.(tx, { changed: true });
    });
  } catch (error) {
    recorder.rethrowIfItFailed(error);
    log.warn(`${REGISTRY_LOG_PREFIX} failed to mark registry row unlinked`, {
      organizationId: input.organizationId,
      userId: input.userId,
    });
  }
}

function registryWriteRecorder(input: {
  recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>;
}): {
  record: RecordWriteInTransaction<OrganizationWriteOutcome> | undefined;
  rethrowIfItFailed: (error: unknown) => void;
} {
  let failed = false;
  const { recordWrite } = input;
  return {
    record:
      recordWrite &&
      (async (tx, written) => {
        try {
          await recordWrite(tx, written);
        } catch (error) {
          failed = true;
          throw error;
        }
      }),
    rethrowIfItFailed(error) {
      if (failed) {
        throw error;
      }
    },
  };
}
