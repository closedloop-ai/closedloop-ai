import { type Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { GITHUB_SYNC_REPO_VERDICT_TTL_MS } from "@/lib/github/github-access";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";
import {
  GitHubRepoSyncDeferralReason,
  GitHubRepoSyncTier,
  type GitHubRepoSyncTier as GitHubRepoSyncTierType,
} from "@/lib/github/github-repo-sync-state";
import { reportGitHubDeliveryCoverageTick } from "./delivery-coverage-metrics";
import { ReconcileRepoStatus } from "./repo-reconcile-status";
import {
  persistFailureSettlement,
  RECONCILE_UNEXPECTED_FAILURE_REASON,
  type ReconcileRepoOutcome,
  reconcileRepo,
} from "./repo-reconciler";

export const RECONCILE_REPO_BATCH = 25;

export const RECONCILE_WAKEUP_BATCH = 3;

const RECONCILE_LOG_PREFIX = "[reconcile-pull-requests]";

export type GitHubReconcileSweepSummary = {
  reposSelected: number;
  reposSwept: number;
  reposDeferredBudget: number;
  reposDeferredContention: number;
  reposReclassified: number;
  reposFailed: number;
  pullRequestsWritten: number;
};

export type GitHubOrgReconcileSummary = GitHubReconcileSweepSummary & {
  reposRemaining: number | null;
};

export const githubPullRequestReconcilerService = {
  async run(
    options: { now?: Date } = {}
  ): Promise<GitHubReconcileSweepSummary> {
    const now = options.now ?? new Date();
    const dueRepos = await selectDueRepos(now);
    let wakeupRepos: SyncStateRow[] = [];
    try {
      wakeupRepos = await selectWakeupRepos(now);
    } catch (error) {
      log.warn(
        "[reconcile-pull-requests] wake-up query failed, continuing with main batch only",
        {
          error: parseError(error),
        }
      );
    }
    const selected: DueRepo[] = [
      ...dueRepos.map((repo) => ({ ...repo, isWakeup: false })),
      ...wakeupRepos.map((repo) => ({ ...repo, isWakeup: true })),
    ];
    const outcomes = await mapWithDbConcurrency(selected, (repo) =>
      reconcileRepoIsolated(repo, now)
    );
    return summarize(selected.length, outcomes);
  },

  async runForOrganization(
    organizationId: string,
    options: { limit: number; now?: Date }
  ): Promise<GitHubOrgReconcileSummary> {
    const now = options.now ?? new Date();
    const limit = Math.max(1, Math.trunc(options.limit));
    const repos = await selectOrgDueRepos(organizationId, limit, now);
    const outcomes = await mapWithDbConcurrency(repos, (repo) =>
      reconcileRepoIsolated({ ...repo, isWakeup: false }, now)
    );
    return {
      ...summarize(repos.length, outcomes),
      reposRemaining: await countRemainingBestEffort(
        organizationId,
        repos.map((repo) => repo.repositoryFullName),
        now
      ),
    };
  },
};

type SyncStateRow = {
  organizationId: string;
  repositoryFullName: string;
  tier?: string | null;
  watermark: Date | null;
  cursor: string | null;
  consecutiveFailureCount: number;
};

type DueRepo = SyncStateRow & {
  isWakeup: boolean;
};

async function selectDueRepos(now: Date): Promise<SyncStateRow[]> {
  return await withDb((db) =>
    db.gitHubRepoSyncState.findMany({
      where: dueRepoWhere(now),
      orderBy: [{ lastSweptAt: { sort: "asc", nulls: "first" } }],
      take: RECONCILE_REPO_BATCH,
      select: SYNC_STATE_SELECT,
    })
  );
}

function dueRepoWhere(now: Date): Prisma.GitHubRepoSyncStateWhereInput {
  return {
    tier: { not: GitHubRepoSyncTier.Unsyncable },
    OR: [
      { nextRetryAt: null },
      { nextRetryAt: { lte: now } },
      { consecutiveFailureCount: 0 },
    ],
  };
}

const SYNC_STATE_SELECT = {
  organizationId: true,
  repositoryFullName: true,
  tier: true,
  watermark: true,
  cursor: true,
  consecutiveFailureCount: true,
} as const;

function selectOrgDueRepos(
  organizationId: string,
  limit: number,
  now: Date
): Promise<SyncStateRow[]> {
  return withDb((db) =>
    db.gitHubRepoSyncState.findMany({
      where: { organizationId, ...dueRepoWhere(now) },
      orderBy: [{ lastSweptAt: { sort: "asc", nulls: "first" } }],
      take: limit,
      select: SYNC_STATE_SELECT,
    })
  );
}

function countOrgDueRepos(
  organizationId: string,
  now: Date,
  handledRepositoryFullNames: string[]
): Promise<number> {
  const handled =
    handledRepositoryFullNames.length === 0
      ? {}
      : { repositoryFullName: { notIn: handledRepositoryFullNames } };
  return withDb((db) =>
    db.gitHubRepoSyncState.count({
      where: { organizationId, ...dueRepoWhere(now), ...handled },
    })
  );
}

async function countRemainingBestEffort(
  organizationId: string,
  handledRepositoryFullNames: string[],
  now: Date
): Promise<number | null> {
  try {
    return await countOrgDueRepos(
      organizationId,
      now,
      handledRepositoryFullNames
    );
  } catch (error) {
    log.warn(`${RECONCILE_LOG_PREFIX} due-repo count failed`, {
      organizationId,
      error: parseError(error),
    });
    return null;
  }
}

async function reconcileRepoIsolated(
  repo: DueRepo,
  now: Date
): Promise<ReconcileRepoOutcome | null> {
  try {
    return await reconcileRepo(
      {
        organizationId: repo.organizationId,
        repositoryFullName: repo.repositoryFullName,
        watermark: repo.watermark,
        cursor: repo.cursor,
        consecutiveFailureCount: repo.consecutiveFailureCount,
      },
      { now }
    );
  } catch (error) {
    log.error(`${RECONCILE_LOG_PREFIX} repo reconcile threw`, {
      organizationId: repo.organizationId,
      repositoryFullName: repo.repositoryFullName,
      error: parseError(error),
    });
    if (repo.isWakeup) {
      await stampSweptBestEffort(repo, now);
    } else {
      await backOffThrownRepoBestEffort(repo, now);
    }
    await reportThrownRepoCoverageBestEffort(repo, now);
    return null;
  }
}

async function reportThrownRepoCoverageBestEffort(
  repo: SyncStateRow,
  now: Date
): Promise<void> {
  try {
    await reportGitHubDeliveryCoverageTick({
      organizationId: repo.organizationId,
      repositoryId: null,
      repositoryFullName: repo.repositoryFullName,
      status: ReconcileRepoStatus.Failed,
      tier: syncTierForCoverage(repo.tier),
      writtenCount: 0,
      deferredReason: null,
      fetchFailureCount: 0,
      targetFetchFailureWriteCount: 0,
      budgetDeferralCount: 0,
      now,
    });
  } catch (error) {
    log.warn(`${RECONCILE_LOG_PREFIX} failed to report throw coverage`, {
      organizationId: repo.organizationId,
      repositoryFullName: repo.repositoryFullName,
      error: parseError(error),
    });
  }
}

function syncTierForCoverage(
  tier: string | null | undefined
): GitHubRepoSyncTierType | undefined {
  if (
    tier === GitHubRepoSyncTier.Installed ||
    tier === GitHubRepoSyncTier.UserToken ||
    tier === GitHubRepoSyncTier.Unsyncable
  ) {
    return tier;
  }
  return undefined;
}

async function backOffThrownRepoBestEffort(
  repo: SyncStateRow,
  now: Date
): Promise<void> {
  try {
    await persistFailureSettlement(repo, now, {
      stampSwept: false,
      reason: RECONCILE_UNEXPECTED_FAILURE_REASON,
    });
  } catch (error) {
    log.warn(`${RECONCILE_LOG_PREFIX} failed to record throw backoff`, {
      organizationId: repo.organizationId,
      repositoryFullName: repo.repositoryFullName,
      error: parseError(error),
    });
  }
}

async function stampSweptBestEffort(
  repo: SyncStateRow,
  now: Date
): Promise<void> {
  try {
    await withDb((db) =>
      db.gitHubRepoSyncState.updateMany({
        where: {
          organizationId: repo.organizationId,
          repositoryFullName: repo.repositoryFullName,
        },
        data: { lastSweptAt: now },
      })
    );
  } catch (error) {
    log.warn(`${RECONCILE_LOG_PREFIX} failed to stamp lastSweptAt`, {
      organizationId: repo.organizationId,
      repositoryFullName: repo.repositoryFullName,
      error: parseError(error),
    });
  }
}

function summarize(
  selected: number,
  outcomes: Array<ReconcileRepoOutcome | null>
): GitHubReconcileSweepSummary {
  const summary: GitHubReconcileSweepSummary = {
    reposSelected: selected,
    reposSwept: 0,
    reposDeferredBudget: 0,
    reposDeferredContention: 0,
    reposReclassified: 0,
    reposFailed: 0,
    pullRequestsWritten: 0,
  };
  for (const result of outcomes) {
    if (!result) {
      summary.reposFailed += 1;
      continue;
    }
    summary.pullRequestsWritten += result.writtenCount;
    if (result.status === ReconcileRepoStatus.Swept) {
      summary.reposSwept += 1;
    } else if (result.status === ReconcileRepoStatus.Deferred) {
      summary[deferralSummaryField(result.deferredReason)] += 1;
    } else if (result.status === ReconcileRepoStatus.Reclassified) {
      summary.reposReclassified += 1;
    } else {
      summary.reposFailed += 1;
    }
  }
  return summary;
}

const DEFERRAL_SUMMARY_FIELD = {
  [GitHubRepoSyncDeferralReason.Budget]: "reposDeferredBudget",
  [GitHubRepoSyncDeferralReason.Contention]: "reposDeferredContention",
} as const satisfies Record<
  GitHubRepoSyncDeferralReason,
  "reposDeferredBudget" | "reposDeferredContention"
>;

function deferralSummaryField(
  reason: GitHubRepoSyncDeferralReason | null
): "reposDeferredBudget" | "reposDeferredContention" {
  return reason ? DEFERRAL_SUMMARY_FIELD[reason] : "reposDeferredBudget";
}

async function selectWakeupRepos(now: Date): Promise<SyncStateRow[]> {
  const staleBefore = new Date(now.getTime() - GITHUB_SYNC_REPO_VERDICT_TTL_MS);
  return await withDb((db) =>
    db.gitHubRepoSyncState.findMany({
      where: {
        tier: GitHubRepoSyncTier.Unsyncable,
        organization: {
          githubUserConnections: {
            some: { revokedAt: null, scopes: { has: GITHUB_REPO_SCOPE } },
          },
        },
        OR: [{ lastSweptAt: null }, { lastSweptAt: { lt: staleBefore } }],
      },
      orderBy: [{ lastSweptAt: { sort: "asc", nulls: "first" } }],
      take: RECONCILE_WAKEUP_BATCH,
      select: SYNC_STATE_SELECT,
    })
  );
}
