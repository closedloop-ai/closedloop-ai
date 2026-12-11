import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { parseRepositoryFullName } from "@repo/api/src/types/branch-repository";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { v7 as uuidv7 } from "uuid";
import {
  activeRepoVerdictBatchWhere,
  activeRepoVerdictWhere,
  type GitHubRepoVerdictRow,
  type GitHubRepoVerdictTarget,
  hasDurableNoAccessVerdict,
} from "@/lib/github/github-capability-store";
import {
  GITHUB_REPO_SCOPE,
  normalizeGitHubName,
} from "@/lib/github/github-connection-credential";
import { findCoveringInstallation } from "@/lib/github/installation-repository-lookup";
import { listVerifiedObservedRepositoryNames } from "@/lib/github/observed-repository-discovery";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";
import { POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

const SYNC_STATE_LOG_PREFIX = "[github/repo-sync-state]";

export const GitHubRepoSyncTier = {
  Installed: "installed",
  UserToken: "user_token",
  Unsyncable: "unsyncable",
} as const;
export type GitHubRepoSyncTier =
  (typeof GitHubRepoSyncTier)[keyof typeof GitHubRepoSyncTier];

export const GitHubRepoSyncDeferralReason = {
  Budget: "budget",
  Contention: "contention",
} as const;
export type GitHubRepoSyncDeferralReason =
  (typeof GitHubRepoSyncDeferralReason)[keyof typeof GitHubRepoSyncDeferralReason];

export type ClassifyRepoSyncTierInput = {
  organizationId: string;
  owner: string;
  repo: string;
  now?: Date;
};

export function resolveRepoSyncTier(signals: {
  hasCoveringInstallation: boolean;
  hasRepoScopedConnection: boolean;
}): GitHubRepoSyncTier {
  if (signals.hasCoveringInstallation) {
    return GitHubRepoSyncTier.Installed;
  }
  if (signals.hasRepoScopedConnection) {
    return GitHubRepoSyncTier.UserToken;
  }
  return GitHubRepoSyncTier.Unsyncable;
}

export async function classifyRepoSyncTier(
  input: ClassifyRepoSyncTierInput
): Promise<GitHubRepoSyncTier> {
  const hasCoveringInstallation = await installationCovers(
    input.organizationId,
    input.owner,
    input.repo
  );
  const hasRepoScopedConnection = hasCoveringInstallation
    ? false
    : await orgHasCoveringRepoScopedConnection(
        input.organizationId,
        { owner: input.owner, repo: input.repo },
        input.now ?? new Date()
      );
  return resolveRepoSyncTier({
    hasCoveringInstallation,
    hasRepoScopedConnection,
  });
}

async function installationCovers(
  organizationId: string,
  owner: string,
  repo: string
): Promise<boolean> {
  const covering = await findCoveringInstallation(
    organizationId,
    `${owner}/${repo}`
  );
  return covering !== null;
}

async function orgHasCoveringRepoScopedConnection(
  organizationId: string,
  target: GitHubRepoVerdictTarget,
  now: Date
): Promise<boolean> {
  const connections = await withDb((db) =>
    db.gitHubUserConnection.findMany({
      where: {
        organizationId,
        revokedAt: null,
        scopes: { has: GITHUB_REPO_SCOPE },
      },
      select: {
        scopes: true,
        capabilities: {
          where: activeRepoVerdictWhere(target, now),
          select: REPO_VERDICT_SELECT,
        },
      },
    })
  );
  return connections.some(
    (connection) =>
      !hasDurableNoAccessVerdict(connection.capabilities, connection.scopes)
  );
}

export async function selectUnbootstrappedOrgIds(
  limit: number
): Promise<string[]> {
  const orgs = await withDb((db) =>
    db.organization.findMany({
      where: {
        githubRepoSyncBootstrappedAt: null,
        OR: [
          {
            githubInstallation: {
              status: GitHubInstallationStatus.ACTIVE,
              repositories: { some: { removedAt: null } },
            },
          },
          {
            pullRequestDetails: {
              some: { repositoryFullName: { not: null } },
            },
          },
          {
            githubObservedRepositories: {
              some: {
                verificationState:
                  GitHubObservedRepositoryVerificationState.Verified,
                githubRepoId: { not: null },
              },
            },
            githubUserConnections: {
              some: { revokedAt: null, scopes: { has: GITHUB_REPO_SCOPE } },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: [
        { githubRepoSyncBootstrapAttemptedAt: { sort: "asc", nulls: "first" } },
        { createdAt: "desc" },
      ],
      take: limit,
    })
  );
  return orgs.map((org) => org.id);
}

export async function markOrgRepoSyncBootstrapAttempt(
  organizationId: string,
  now: Date
): Promise<void> {
  await withDb((db) =>
    db.organization.updateMany({
      where: { id: organizationId },
      data: { githubRepoSyncBootstrapAttemptedAt: now },
    })
  );
}

export type ReconcileOrgRepoSyncStatesResult = {
  repoCount: number;
  failedRepoCount: number;
  settled: boolean;
};

export async function reconcileOrgRepoSyncStates(
  organizationId: string,
  options: { now?: Date } = {}
): Promise<ReconcileOrgRepoSyncStatesResult> {
  const now = options.now ?? new Date();
  const installationRepos = await withDb((db) =>
    db.gitHubInstallationRepository.findMany({
      where: {
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
        removedAt: null,
      },
      select: { fullName: true },
    })
  );
  const projectionRepos = await withDb((db) =>
    db.pullRequestDetail.groupBy({
      by: ["repositoryFullName"],
      where: { organizationId, repositoryFullName: { not: null } },
    })
  );
  const observedFullNames =
    await listVerifiedObservedRepositoryNames(organizationId);
  const coveredFullNames = new Set(
    installationRepos.map((row) => normalizeRepoFullName(row.fullName))
  );
  const allFullNames = new Set<string>(coveredFullNames);
  for (const row of projectionRepos) {
    if (row.repositoryFullName) {
      allFullNames.add(normalizeRepoFullName(row.repositoryFullName));
    }
  }
  for (const fullName of observedFullNames) {
    allFullNames.add(normalizeRepoFullName(fullName));
  }
  const fullNames = [...allFullNames].sort();
  const coverage = await loadOrgRepoScopedCoverage(
    organizationId,
    fullNames,
    now
  );
  const failures = await upsertOrgRepoSyncStates({
    organizationId,
    fullNames,
    coveredFullNames,
    coverage,
    now,
  });

  if (failures.length > 0) {
    logIncompleteRepoSyncPass(organizationId, fullNames.length, failures);
  }

  const settled = failures.length === 0 && fullNames.length > 0;
  if (settled) {
    await markOrgRepoSyncBootstrapComplete(organizationId, now);
  }

  return {
    repoCount: fullNames.length,
    failedRepoCount: failures.length,
    settled,
  };
}

const REPO_SYNC_TIER_BINDS_PER_ROW = 6;

export const REPO_SYNC_TIER_UPSERT_CHUNK_SIZE = Math.floor(
  POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS /
    REPO_SYNC_TIER_BINDS_PER_ROW /
    2
);

export async function reconcileOrgRepoSyncStatesBestEffort(
  organizationId: string,
  options: { now?: Date } = {}
): Promise<void> {
  try {
    const result = await reconcileOrgRepoSyncStates(organizationId, options);
    log.info(`${SYNC_STATE_LOG_PREFIX} reconciled org repo sync tiers`, {
      organizationId,
      repoCount: result.repoCount,
      failedRepoCount: result.failedRepoCount,
      settled: result.settled,
    });
  } catch (error) {
    log.warn(
      `${SYNC_STATE_LOG_PREFIX} failed to reconcile org repo sync tiers`,
      { organizationId, error: parseError(error) }
    );
  }
}

const REPO_VERDICT_SELECT = {
  credentialKind: true,
  denialReason: true,
  checkedAt: true,
  expiresAt: true,
} as const;

async function loadOrgRepoScopedCoverage(
  organizationId: string,
  repositoryFullNames: readonly string[],
  now: Date
): Promise<(repositoryFullName: string) => boolean> {
  const connections = await withDb((db) =>
    db.gitHubUserConnection.findMany({
      where: {
        organizationId,
        revokedAt: null,
        scopes: { has: GITHUB_REPO_SCOPE },
      },
      select: { id: true, scopes: true },
    })
  );
  if (connections.length === 0 || repositoryFullNames.length === 0) {
    return () => false;
  }
  const verdicts = await withDb((db) =>
    db.gitHubAccessCapability.findMany({
      where: {
        ...activeRepoVerdictBatchWhere(
          repositoryFullNames.map(verdictTargetFromFullName),
          now
        ),
        organizationId,
        githubUserConnectionId: { in: connections.map((row) => row.id) },
        denialReason: { not: null },
      },
      select: {
        githubUserConnectionId: true,
        normalizedTargetOwner: true,
        targetRepo: true,
        ...REPO_VERDICT_SELECT,
      },
    })
  );
  const denialsByRepo = groupDenialsByRepo(verdicts);
  return (repositoryFullName: string) => {
    const byConnection = denialsByRepo.get(verdictRepoKey(repositoryFullName));
    if (!byConnection) {
      return true;
    }
    return connections.some(
      (connection) =>
        !hasDurableNoAccessVerdict(
          byConnection.get(connection.id) ?? [],
          connection.scopes
        )
    );
  };
}

function groupDenialsByRepo(
  verdicts: readonly (GitHubRepoVerdictRow & {
    githubUserConnectionId: string;
    normalizedTargetOwner: string;
    targetRepo: string | null;
  })[]
): Map<string, Map<string, GitHubRepoVerdictRow[]>> {
  const denialsByRepo = new Map<string, Map<string, GitHubRepoVerdictRow[]>>();
  for (const verdict of verdicts) {
    if (!verdict.targetRepo) {
      continue;
    }
    const repoKey = `${verdict.normalizedTargetOwner}/${verdict.targetRepo}`;
    let byConnection = denialsByRepo.get(repoKey);
    if (!byConnection) {
      byConnection = new Map<string, GitHubRepoVerdictRow[]>();
      denialsByRepo.set(repoKey, byConnection);
    }
    const rows = byConnection.get(verdict.githubUserConnectionId) ?? [];
    rows.push(verdict);
    byConnection.set(verdict.githubUserConnectionId, rows);
  }
  return denialsByRepo;
}

function verdictRepoKey(repositoryFullName: string): string {
  const target = verdictTargetFromFullName(repositoryFullName);
  return `${normalizeGitHubName(target.owner)}/${normalizeGitHubName(target.repo)}`;
}

function verdictTargetFromFullName(
  repositoryFullName: string
): GitHubRepoVerdictTarget {
  return parseRepositoryFullName(repositoryFullName) ?? { owner: "", repo: "" };
}

export const FAILED_REPO_LOG_SAMPLE = 10;

type RepoSyncStateUpsertFailure = {
  repositoryFullName: string;
  error: string;
};

async function upsertOrgRepoSyncStates(input: {
  organizationId: string;
  fullNames: readonly string[];
  coveredFullNames: ReadonlySet<string>;
  coverage: (repositoryFullName: string) => boolean;
  now: Date;
}): Promise<RepoSyncStateUpsertFailure[]> {
  const { organizationId, now } = input;
  const rows = input.fullNames.map((repositoryFullName) => ({
    repositoryFullName,
    tier: batchRepoSyncTier(repositoryFullName, input),
  }));
  const failures: RepoSyncStateUpsertFailure[] = [];
  const fallbacks: { chunkSize: number; error: string }[] = [];
  for (
    let start = 0;
    start < rows.length;
    start += REPO_SYNC_TIER_UPSERT_CHUNK_SIZE
  ) {
    const chunk = rows.slice(start, start + REPO_SYNC_TIER_UPSERT_CHUNK_SIZE);
    const values = Prisma.join(
      chunk.map(
        (row) => Prisma.sql`(
          ${uuidv7()}::uuid,
          ${organizationId}::uuid,
          ${row.repositoryFullName},
          ${row.tier},
          ${now},
          ${now}
        )`
      )
    );
    try {
      await withDb((db) =>
        db.$executeRaw(Prisma.sql`
          INSERT INTO "github_repo_sync_state" (
            "id",
            "organization_id",
            "repository_full_name",
            "tier",
            "last_tier_evaluated_at",
            "updated_at"
          )
          VALUES ${values}
          ON CONFLICT ("organization_id", "repository_full_name") DO UPDATE SET
            "tier" = EXCLUDED."tier",
            "last_tier_evaluated_at" = EXCLUDED."last_tier_evaluated_at",
            "updated_at" = EXCLUDED."updated_at"
        `)
      );
    } catch (error) {
      fallbacks.push({ chunkSize: chunk.length, error: parseError(error) });
      failures.push(
        ...(await upsertRepoSyncTiersPerRepo(organizationId, chunk, now))
      );
    }
  }
  if (fallbacks.length > 0) {
    log.warn(
      `${SYNC_STATE_LOG_PREFIX} bulk tier upsert fell back to per-repo writes`,
      {
        organizationId,
        chunkCount: fallbacks.length,
        repoCount: fallbacks.reduce((sum, entry) => sum + entry.chunkSize, 0),
        error: fallbacks[0].error,
      }
    );
  }
  return failures;
}

const MAX_REPO_UPSERT_FALLBACK_FAILURES = 5;

async function upsertRepoSyncTiersPerRepo(
  organizationId: string,
  rows: readonly { repositoryFullName: string; tier: GitHubRepoSyncTier }[],
  now: Date
): Promise<RepoSyncStateUpsertFailure[]> {
  const failures: RepoSyncStateUpsertFailure[] = [];
  for (const { repositoryFullName, tier } of rows) {
    if (failures.length >= MAX_REPO_UPSERT_FALLBACK_FAILURES) {
      failures.push({
        repositoryFullName,
        error: "skipped: repo-upsert fallback budget exhausted",
      });
      continue;
    }
    try {
      await withDb((db) =>
        db.gitHubRepoSyncState.upsert({
          where: {
            organizationId_repositoryFullName: {
              organizationId,
              repositoryFullName,
            },
          },
          create: {
            organizationId,
            repositoryFullName,
            tier,
            lastTierEvaluatedAt: now,
          },
          update: { tier, lastTierEvaluatedAt: now },
        })
      );
    } catch (error) {
      failures.push({ repositoryFullName, error: parseError(error) });
    }
  }
  return failures;
}

function logIncompleteRepoSyncPass(
  organizationId: string,
  repoCount: number,
  failures: readonly RepoSyncStateUpsertFailure[]
): void {
  const detail = {
    organizationId,
    repoCount,
    failedRepoCount: failures.length,
    failedRepoSample: failures.slice(0, FAILED_REPO_LOG_SAMPLE),
  };
  if (failures.length === repoCount) {
    log.error(
      `${SYNC_STATE_LOG_PREFIX} org repo sync tier pass failed`,
      detail
    );
    return;
  }
  log.warn(
    `${SYNC_STATE_LOG_PREFIX} org repo sync tier pass incomplete`,
    detail
  );
}

async function markOrgRepoSyncBootstrapComplete(
  organizationId: string,
  now: Date
): Promise<void> {
  await withDb((db) =>
    db.organization.updateMany({
      where: { id: organizationId },
      data: { githubRepoSyncBootstrappedAt: now },
    })
  );
}

export async function markOrgRepoSyncBootstrapStale(
  organizationId: string
): Promise<void> {
  await withDb((db) =>
    db.organization.updateMany({
      where: { id: organizationId },
      data: { githubRepoSyncBootstrappedAt: null },
    })
  );
}

function batchRepoSyncTier(
  repositoryFullName: string,
  signals: {
    coveredFullNames: ReadonlySet<string>;
    coverage: (repositoryFullName: string) => boolean;
  }
): GitHubRepoSyncTier {
  if (!parseRepositoryFullName(repositoryFullName)) {
    return GitHubRepoSyncTier.Unsyncable;
  }
  return resolveRepoSyncTier({
    hasCoveringInstallation: signals.coveredFullNames.has(repositoryFullName),
    hasRepoScopedConnection: signals.coverage(repositoryFullName),
  });
}
