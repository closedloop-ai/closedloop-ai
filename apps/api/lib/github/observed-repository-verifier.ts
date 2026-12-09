import { randomUUID } from "node:crypto";
import { parseRepositoryFullName } from "@repo/api/src/types/branch-repository";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import {
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import { RepositoryDefaultSource } from "@repo/api/src/types/repository-default-identity";
import { type Prisma, withDb } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github";
import { classifyGitHubRepositoryAccessProbeError } from "@repo/github/provider-error-classification";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { computeNextRetryAt } from "@/lib/github/github-retry-backoff";
import {
  type GetGitHubSyncClientOptions,
  type GitHubSyncClient,
  getGitHubSyncClient,
} from "@/lib/github/github-sync-client-pool";
import { GitHubSyncRepoAccessOutcome } from "@/lib/github/github-sync-pool-observations";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";
import {
  mapGitHubRepositoryDefaultAuthority,
  repositoryDefaultAuthorityPersistenceData,
} from "@/lib/github/repository-default-authority";
import { fetchCredentialTypeFromKind } from "@/lib/github-fetch-provenance";

const VERIFIER_LOG_PREFIX = "[github/observed-repository-verifier]";

export const OBSERVED_REPOSITORY_VERIFY_BATCH = 10;

export const OBSERVED_REPOSITORY_UNDRAWABLE_RETRY_MS = 6 * 60 * 60 * 1000;

export const OBSERVED_REPOSITORY_CONTENTION_RETRY_MS = 15 * 60 * 1000;

export const OBSERVED_REPOSITORY_DENIAL_ATTEMPTS = 3;

export const OBSERVED_REPOSITORY_DENIAL_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

export const ObservedRepositoryVerifyOutcome = {
  Verified: "verified",
  Denied: "denied",
  Deferred: "deferred",
} as const;
export type ObservedRepositoryVerifyOutcome =
  (typeof ObservedRepositoryVerifyOutcome)[keyof typeof ObservedRepositoryVerifyOutcome];

export type VerifyObservedRepositoriesSummary = {
  attempted: number;
  verified: number;
  denied: number;
  deferred: number;
};

type DueObservedRepositoryRow = {
  id: string;
  repositoryFullName: string;
  verificationState: string;
  consecutiveVerificationFailureCount: number;
  consecutiveNoAccessCount: number;
};

export async function verifyObservedRepositories(
  input: { organizationId: string; limit?: number },
  options: GetGitHubSyncClientOptions = {}
): Promise<VerifyObservedRepositoriesSummary> {
  const now = options.now ?? new Date();
  const rows = await selectDueObservedRepositories(
    input.organizationId,
    input.limit ?? OBSERVED_REPOSITORY_VERIFY_BATCH,
    now
  );
  const summary: VerifyObservedRepositoriesSummary = {
    attempted: rows.length,
    verified: 0,
    denied: 0,
    deferred: 0,
  };
  for (const row of rows) {
    const outcome = await verifyObservedRepository(
      input.organizationId,
      row,
      options,
      now
    );
    if (outcome === ObservedRepositoryVerifyOutcome.Verified) {
      summary.verified += 1;
    } else if (outcome === ObservedRepositoryVerifyOutcome.Denied) {
      summary.denied += 1;
    } else {
      summary.deferred += 1;
    }
  }
  return summary;
}

async function selectDueObservedRepositories(
  organizationId: string,
  limit: number,
  now: Date
): Promise<DueObservedRepositoryRow[]> {
  return await withDb((db) =>
    db.gitHubObservedRepository.findMany({
      where: {
        organizationId,
        ...dueObservedRepositoryWhere(now),
      },
      orderBy: [
        { observedSessionCount: "desc" },
        { lastObservedAt: "desc" },
        { id: "asc" },
      ],
      take: Math.max(1, limit),
      select: {
        id: true,
        repositoryFullName: true,
        verificationState: true,
        consecutiveVerificationFailureCount: true,
        consecutiveNoAccessCount: true,
      },
    })
  );
}

async function verifyObservedRepository(
  organizationId: string,
  row: DueObservedRepositoryRow,
  options: GetGitHubSyncClientOptions,
  now: Date
): Promise<ObservedRepositoryVerifyOutcome> {
  const target = parseRepositoryFullName(row.repositoryFullName);
  if (!target) {
    log.warn(`${VERIFIER_LOG_PREFIX} malformed repositoryFullName`, {
      organizationId,
      observedRepositoryId: row.id,
    });
    return await settleDenied(row, {
      reason: GitHubAccessDenialReason.Unavailable,
      recheckAt: null,
      now,
    });
  }

  const clientResult = await getGitHubSyncClient(
    { organizationId, target },
    options
  );
  if (!clientResult.ok) {
    await persistUndrawable(row, clientResult.error.reason, now);
    return ObservedRepositoryVerifyOutcome.Deferred;
  }

  const client = clientResult.value;
  let repository: VerifiedRepositoryPayload;
  try {
    repository = (await client.octokit.rest.repos.get(target)).data;
  } catch (error) {
    return await handleReadFailure(row, { client, error, now });
  }
  await recordRepoAccessBestEffort(client, GitHubSyncRepoAccessOutcome.Ok, row);
  return await settleVerified(row, { organizationId, client, now, repository });
}

async function persistUndrawable(
  row: DueObservedRepositoryRow,
  reason: GitHubAccessDenialReason,
  now: Date
): Promise<void> {
  const retryMs =
    reason === GitHubAccessDenialReason.Contention
      ? OBSERVED_REPOSITORY_CONTENTION_RETRY_MS
      : OBSERVED_REPOSITORY_UNDRAWABLE_RETRY_MS;
  await updateObservedRepository(row, {
    lastVerificationAttemptAt: now,
    nextVerificationAt: new Date(now.getTime() + retryMs),
  });
  log.info(`${VERIFIER_LOG_PREFIX} no credential available`, {
    observedRepositoryId: row.id,
    reason,
  });
}

async function handleReadFailure(
  row: DueObservedRepositoryRow,
  context: { client: GitHubSyncClient; error: unknown; now: Date }
): Promise<ObservedRepositoryVerifyOutcome> {
  const classification = classifyGitHubRepositoryAccessProbeError(
    context.error,
    context.now.getTime()
  );
  const attempt = row.consecutiveVerificationFailureCount + 1;
  if (
    classification.status !== GitHubProviderResultStatus.ProviderRepoNotFound
  ) {
    await persistTransientFailure(row, attempt, context.now);
    return ObservedRepositoryVerifyOutcome.Deferred;
  }
  await recordRepoAccessBestEffort(
    context.client,
    GitHubSyncRepoAccessOutcome.NoAccess,
    row
  );
  const noAccessAttempt = row.consecutiveNoAccessCount + 1;
  if (noAccessAttempt < OBSERVED_REPOSITORY_DENIAL_ATTEMPTS) {
    await persistNoAccessAttempt(
      row,
      { attempt, noAccessAttempt },
      context.now
    );
    return ObservedRepositoryVerifyOutcome.Deferred;
  }
  return await settleDenied(row, {
    reason: GitHubAccessDenialReason.NoInstallation,
    recheckAt: new Date(
      context.now.getTime() + OBSERVED_REPOSITORY_DENIAL_RECHECK_MS
    ),
    now: context.now,
  });
}

async function recordRepoAccessBestEffort(
  client: GitHubSyncClient,
  outcome: GitHubSyncRepoAccessOutcome,
  row: DueObservedRepositoryRow
): Promise<void> {
  try {
    await client.recordRepoAccess(outcome);
  } catch (error) {
    log.warn(`${VERIFIER_LOG_PREFIX} failed to record repo access`, {
      observedRepositoryId: row.id,
      outcome,
      error: parseError(error),
    });
  }
}

async function persistTransientFailure(
  row: DueObservedRepositoryRow,
  attempt: number,
  now: Date
): Promise<void> {
  await updateObservedRepository(row, {
    lastVerificationAttemptAt: now,
    consecutiveVerificationFailureCount: attempt,
    nextVerificationAt: computeNextRetryAt(attempt, now),
  });
}

async function persistNoAccessAttempt(
  row: DueObservedRepositoryRow,
  attempts: { attempt: number; noAccessAttempt: number },
  now: Date
): Promise<void> {
  await updateObservedRepository(row, {
    lastVerificationAttemptAt: now,
    consecutiveVerificationFailureCount: attempts.attempt,
    consecutiveNoAccessCount: attempts.noAccessAttempt,
    nextVerificationAt: computeNextRetryAt(attempts.attempt, now),
  });
}

async function settleDenied(
  row: DueObservedRepositoryRow,
  context: {
    reason: GitHubAccessDenialReason;
    recheckAt: Date | null;
    now: Date;
  }
): Promise<ObservedRepositoryVerifyOutcome> {
  const settled = await updateObservedRepository(row, {
    verificationState: GitHubObservedRepositoryVerificationState.Denied,
    deniedReason: context.reason,
    lastVerificationAttemptAt: context.now,
    consecutiveNoAccessCount: 0,
    nextVerificationAt: context.recheckAt,
  });
  return settled
    ? ObservedRepositoryVerifyOutcome.Denied
    : ObservedRepositoryVerifyOutcome.Deferred;
}

async function settleVerified(
  row: DueObservedRepositoryRow,
  context: {
    organizationId: string;
    client: GitHubSyncClient;
    now: Date;
    repository: VerifiedRepositoryPayload;
  }
): Promise<ObservedRepositoryVerifyOutcome> {
  const { client, now, repository } = context;
  const authority = mapGitHubRepositoryDefaultAuthority({
    providerRepositoryId: String(repository.id),
    fullName: repository.full_name,
    defaultBranch: repository.default_branch,
    source: RepositoryDefaultSource.RepositoryRest,
    mechanism: GitHubFetchMechanism.Rest,
    trigger: GitHubFetchTrigger.Backfill,
    credentialType: fetchCredentialTypeFromKind(client.kind),
    ...(client.credentialOwnerId
      ? { credentialOwnerId: client.credentialOwnerId }
      : {}),
    observationKey: randomUUID(),
    observedAt: now,
  });
  const settled = await updateObservedRepository(row, {
    verificationState: GitHubObservedRepositoryVerificationState.Verified,
    githubRepoId: String(repository.id),
    owner: repository.owner.login,
    name: repository.name,
    htmlUrl: repository.html_url,
    isPrivate: repository.private,
    lastPushedAt: parsePushedAt(repository.pushed_at),
    lastVerificationAttemptAt: now,
    consecutiveVerificationFailureCount: 0,
    consecutiveNoAccessCount: 0,
    nextVerificationAt: null,
    deniedReason: null,
    ...repositoryDefaultAuthorityPersistenceData(authority),
  });
  return settled
    ? ObservedRepositoryVerifyOutcome.Verified
    : ObservedRepositoryVerifyOutcome.Deferred;
}

function parsePushedAt(pushedAt: string | null | undefined): Date | null {
  if (!pushedAt) {
    return null;
  }
  const parsed = new Date(pushedAt);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

async function updateObservedRepository(
  row: DueObservedRepositoryRow,
  data: Prisma.GitHubObservedRepositoryUpdateManyMutationInput
): Promise<boolean> {
  try {
    const { count } = await withDb((db) =>
      db.gitHubObservedRepository.updateMany({
        where: { id: row.id, verificationState: row.verificationState },
        data,
      })
    );
    if (count === 0) {
      log.info(`${VERIFIER_LOG_PREFIX} row settled by a concurrent sweep`, {
        observedRepositoryId: row.id,
        verificationState: row.verificationState,
      });
    }
    return count > 0;
  } catch (error) {
    log.warn(`${VERIFIER_LOG_PREFIX} failed to persist verification state`, {
      observedRepositoryId: row.id,
      error: parseError(error),
    });
    return false;
  }
}

type VerifiedRepositoryPayload = {
  id: number;
  full_name: string;
  name: string;
  owner: { login: string };
  html_url: string;
  private: boolean;
  default_branch?: string;
  pushed_at?: string | null;
};

export function dueObservedRepositoryWhere(
  now: Date
): Prisma.GitHubObservedRepositoryWhereInput {
  return {
    OR: [
      {
        verificationState: GitHubObservedRepositoryVerificationState.Pending,
        OR: [
          { nextVerificationAt: null },
          { nextVerificationAt: { lte: now } },
        ],
      },
      {
        verificationState: GitHubObservedRepositoryVerificationState.Denied,
        nextVerificationAt: { lte: now },
      },
    ],
  };
}

export async function clearPendingVerificationBackoff(
  organizationId: string
): Promise<number> {
  const { count } = await withDb((db) =>
    db.gitHubObservedRepository.updateMany({
      where: {
        organizationId,
        verificationState: GitHubObservedRepositoryVerificationState.Pending,
        nextVerificationAt: { not: null },
      },
      data: { nextVerificationAt: null },
    })
  );
  return count;
}
