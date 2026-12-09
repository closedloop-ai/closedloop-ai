import { randomUUID } from "node:crypto";
import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { parseRepositoryFullName } from "@repo/api/src/types/branch-repository";
import {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import type {
  GitHubBundledPullRequestsObservation,
  GitHubReadModelPullRequest,
  GitHubRepositoryDefaultObservationContext,
} from "@repo/api/src/types/github-read-model";
import {
  GitHubBundledPullRequestsStopReason,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model";
import {
  type RepositoryDefaultProvenance,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity";
import { withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  queryBundledPullRequestsWithProviderResult,
  queryPullRequestsByNumberWithProviderResult,
} from "@repo/github";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  RECONCILE_SELF_HEAL_BATCH,
  RECONCILE_SELF_HEAL_DEBOUNCE_MS,
} from "@/app/cron/reconcile-pull-requests/constants";
import {
  reconcileTargetedSessionLinkedPullRequests,
  TargetedReconcileStatus,
} from "@/app/cron/reconcile-pull-requests/targeted-reconciler";
import {
  classifyRepoSyncTier,
  GitHubRepoSyncDeferralReason,
  GitHubRepoSyncTier,
} from "@/lib/github/github-repo-sync-state";
import {
  BACKOFF_MAX_MS,
  computeNextRetryAt,
} from "@/lib/github/github-retry-backoff";
import {
  recordSyncClientNoAccessIfRepoDenied,
  recordSyncClientRateLimits,
} from "@/lib/github/github-sync-client-feedback";
import {
  type GetGitHubSyncClientOptions,
  type GitHubSyncClient,
  getGitHubSyncClient,
} from "@/lib/github/github-sync-client-pool";
import { GitHubSyncRepoAccessOutcome } from "@/lib/github/github-sync-pool-observations";
import { findInstallationRepositoryId } from "@/lib/github/installation-repository-lookup";
import { fetchCredentialTypeFromKind } from "@/lib/github-fetch-provenance";
import { reportGitHubDeliveryCoverageTick } from "./delivery-coverage-metrics";
import {
  resolveReconcileTargets,
  writeReconciledPullRequest,
  writeReconciledPullRequestFailures,
} from "./reconcile-projection-write";
import {
  ReconcileRepoStatus,
  type ReconcileRepoStatus as ReconcileRepoStatusType,
} from "./repo-reconcile-status";
import { selectCoverageGapPullRequestTargets } from "./session-linked-targets";
import { selectUnverifiedPullRequestTargets } from "./unverified-pull-request-targets";

export const RECONCILE_MAX_PAGES = 8;
export const RECONCILE_MAX_ITEMS = 200;

const RECONCILE_LOG_PREFIX = "[reconcile-pull-requests]";

export type ReconcileRepoInput = {
  organizationId: string;
  repositoryFullName: string;
  watermark: Date | null;
  cursor: string | null;
  consecutiveFailureCount: number;
};

export type ReconcileRepoOutcome = {
  repositoryFullName: string;
  status: ReconcileRepoStatusType;
  tier?: GitHubRepoSyncTier;
  writtenCount: number;
  deferredReason: GitHubRepoSyncDeferralReason | null;
};

export async function reconcileRepo(
  input: ReconcileRepoInput,
  options: GetGitHubSyncClientOptions = {}
): Promise<ReconcileRepoOutcome> {
  const now = options.now ?? new Date();
  const identity = parseRepositoryFullName(input.repositoryFullName);
  if (!identity) {
    log.warn(`${RECONCILE_LOG_PREFIX} malformed repositoryFullName`, {
      organizationId: input.organizationId,
      repositoryFullName: input.repositoryFullName,
    });
    await persistState(input, {
      tier: GitHubRepoSyncTier.Unsyncable,
      deferredReason: null,
      now,
    });
    await reportGitHubDeliveryCoverageTick({
      ...input,
      repositoryId: null,
      status: ReconcileRepoStatus.Reclassified,
      tier: GitHubRepoSyncTier.Unsyncable,
      writtenCount: 0,
      deferredReason: null,
      fetchFailureCount: 0,
      targetFetchFailureWriteCount: 0,
      budgetDeferralCount: 0,
      now,
    });
    return outcome(input, ReconcileRepoStatus.Reclassified, {
      tier: GitHubRepoSyncTier.Unsyncable,
    });
  }
  const { owner, repo } = identity;

  const repositoryId = await findInstallationRepositoryId(
    input.organizationId,
    input.repositoryFullName
  );

  const clientResult = await getGitHubSyncClient(
    { organizationId: input.organizationId, target: { owner, repo } },
    options
  );
  if (!clientResult.ok) {
    return await handleDenial(input, clientResult.error.reason, {
      owner,
      repo,
      repositoryId,
      now,
    });
  }

  const client = clientResult.value;
  const observations: GitHubBundledPullRequestsObservation[] = [];
  const authorityProvenance: RepositoryDefaultProvenance = {
    source: RepositoryDefaultSource.PullRequestGraphql,
    mechanism: GitHubFetchMechanism.Graphql,
    trigger: GitHubFetchTrigger.Backfill,
    credentialType: fetchCredentialTypeFromKind(client.kind),
    ...(client.credentialOwnerId
      ? { credentialOwnerId: client.credentialOwnerId }
      : {}),
    observationKey: randomUUID(),
    observedAt: now.toISOString(),
  };
  const observationContext = {
    mechanism: authorityProvenance.mechanism,
    trigger: authorityProvenance.trigger,
    credentialType: authorityProvenance.credentialType,
    ...(authorityProvenance.credentialOwnerId
      ? { credentialOwnerId: authorityProvenance.credentialOwnerId }
      : {}),
    observationKey: authorityProvenance.observationKey,
    observedAt: authorityProvenance.observedAt,
  };

  const tier = tierFromClient(client);
  if (tier === GitHubRepoSyncTier.UserToken) {
    return await handleTargetedReconciliation(input, {
      authorityProvenance,
      client,
      now,
      owner,
      repo,
      repositoryId,
      tier,
    });
  }

  const selfHealNumbers = await selectSelfHealTargets(
    input.organizationId,
    repositoryId,
    input.repositoryFullName,
    now
  );
  const coverageGapNumbers = (
    await selectCoverageGapPullRequestTargets({
      organizationId: input.organizationId,
      repositoryId,
      repositoryFullName: input.repositoryFullName,
      now,
    })
  ).map((target) => target.number);
  const unverifiedNumbers = await selectUnverifiedPullRequestTargets({
    organizationId: input.organizationId,
    repositoryId,
    repositoryFullName: input.repositoryFullName,
    now,
  });
  const refreshNumbers = [
    ...new Set([
      ...selfHealNumbers,
      ...coverageGapNumbers,
      ...unverifiedNumbers,
    ]),
  ];
  const fetchResult = await queryBundledPullRequestsWithProviderResult(
    client.octokit,
    owner,
    repo,
    [],
    {
      after: input.cursor,
      maxItems: RECONCILE_MAX_ITEMS,
      maxPages: RECONCILE_MAX_PAGES,
      includeStatusCheckRollup: false,
      ...(input.cursor === null && input.watermark
        ? { stopAtUpdatedAt: input.watermark.toISOString() }
        : {}),
    },
    (observation) => observations.push(observation),
    observationContext
  );

  await recordSyncClientRateLimits(client, observations, {
    logPrefix: RECONCILE_LOG_PREFIX,
    organizationId: input.organizationId,
    repositoryFullName: input.repositoryFullName,
  });

  if (fetchResult.status !== GitHubProviderResultStatus.Success) {
    let targetFetchFailureWriteCount = 0;
    try {
      targetFetchFailureWriteCount = await writeReconciledPullRequestFailures({
        organizationId: input.organizationId,
        repositoryId,
        repositoryFullName: input.repositoryFullName,
        pullRequestNumbers: refreshNumbers,
        result: fetchResult,
        provenance: authorityProvenance,
      });
    } catch (error) {
      log.warn(`${RECONCILE_LOG_PREFIX} failed to write PR failure records`, {
        organizationId: input.organizationId,
        repositoryFullName: input.repositoryFullName,
        error: parseError(error),
      });
    }
    await recordSyncClientNoAccessIfRepoDenied(client, fetchResult.status, {
      logPrefix: RECONCILE_LOG_PREFIX,
      organizationId: input.organizationId,
      repositoryFullName: input.repositoryFullName,
    });
    await persistFailure(input, now, fetchResult.status);
    await reportGitHubDeliveryCoverageTick({
      ...input,
      repositoryId,
      status: ReconcileRepoStatus.Failed,
      tier: tierFromClient(client),
      writtenCount: 0,
      deferredReason: null,
      resultReason: fetchResult.status,
      fetchFailureCount: 1,
      targetFetchFailureWriteCount,
      budgetDeferralCount: 0,
      now,
    });
    return outcome(input, ReconcileRepoStatus.Failed, {
      tier: tierFromClient(client),
    });
  }

  await client.recordRepoAccess(GitHubSyncRepoAccessOutcome.Ok);

  const draining = input.cursor !== null;
  const writeContext = {
    organizationId: input.organizationId,
    repositoryId,
    repositoryFullName: input.repositoryFullName,
    credentialKind: client.kind,
    credentialOwnerId: client.credentialOwnerId,
    now,
  };
  const windowNumbers = new Set(
    fetchResult.value.pullRequests.map((pullRequest) => pullRequest.number)
  );
  const refreshInWindow = refreshNumbers.filter((number) =>
    windowNumbers.has(number)
  );
  const refreshRemaining = refreshNumbers.filter(
    (number) => !windowNumbers.has(number)
  );

  const written = await applyFetchedPullRequests(
    fetchResult.value.pullRequests,
    input.watermark,
    new Set(refreshInWindow),
    draining,
    writeContext
  );

  await stampRefreshAttempts(
    input.organizationId,
    repositoryId,
    input.repositoryFullName,
    refreshInWindow,
    now
  );

  const stoppedShort =
    fetchResult.value.stopReason ===
      GitHubBundledPullRequestsStopReason.BudgetLow ||
    fetchResult.value.stopReason ===
      GitHubBundledPullRequestsStopReason.ProviderRateLimit;

  const refreshedByNumber = stoppedShort
    ? 0
    : await refreshTargetsByNumber(client, {
        owner,
        repo,
        numbers: refreshRemaining,
        input,
        repositoryId,
        provenance: authorityProvenance,
        observationContext,
        writeContext,
        now,
      });

  if (stoppedShort && refreshRemaining.length > 0) {
    log.info(
      `${RECONCILE_LOG_PREFIX} skipped by-number refresh; window stopped short`,
      {
        organizationId: input.organizationId,
        repositoryFullName: input.repositoryFullName,
        stopReason: fetchResult.value.stopReason,
        deferredTargets: refreshRemaining.length,
      }
    );
  }

  const moreToDrain =
    fetchResult.value.truncated === true &&
    (draining ||
      pageEntirelyNewerThan(fetchResult.value.pullRequests, input.watermark));
  const nextCursor = moreToDrain
    ? (fetchResult.value.nextCursor ?? null)
    : null;
  await persistState(input, {
    tier,
    watermark: maxDate(input.watermark, written.newestUpdatedAt),
    cursor: nextCursor,
    deferredReason: null,
    resetFailures: true,
    now,
  });
  await reportGitHubDeliveryCoverageTick({
    ...input,
    repositoryId,
    status: ReconcileRepoStatus.Swept,
    tier,
    writtenCount: written.writtenCount + refreshedByNumber,
    deferredReason: null,
    fetchFailureCount: 0,
    targetFetchFailureWriteCount: 0,
    budgetDeferralCount: 0,
    now,
  });

  return {
    repositoryFullName: input.repositoryFullName,
    status: ReconcileRepoStatus.Swept,
    tier,
    writtenCount: written.writtenCount + refreshedByNumber,
    deferredReason: null,
  };
}

function tierFromClient(client: GitHubSyncClient): GitHubRepoSyncTier {
  return client.kind === GitHubCredentialKind.Installation
    ? GitHubRepoSyncTier.Installed
    : GitHubRepoSyncTier.UserToken;
}

async function handleTargetedReconciliation(
  input: ReconcileRepoInput,
  context: {
    authorityProvenance: RepositoryDefaultProvenance;
    client: GitHubSyncClient;
    now: Date;
    owner: string;
    repo: string;
    repositoryId: string | null;
    tier: GitHubRepoSyncTier;
  }
): Promise<ReconcileRepoOutcome> {
  const targeted = await reconcileTargetedSessionLinkedPullRequests({
    organizationId: input.organizationId,
    repositoryId: context.repositoryId,
    repositoryFullName: input.repositoryFullName,
    owner: context.owner,
    repo: context.repo,
    client: context.client,
    provenance: context.authorityProvenance,
    now: context.now,
  });
  await recordSyncClientRateLimits(context.client, targeted.observations, {
    logPrefix: RECONCILE_LOG_PREFIX,
    organizationId: input.organizationId,
    repositoryFullName: input.repositoryFullName,
  });
  if (targeted.status === TargetedReconcileStatus.FetchFailed) {
    try {
      await writeReconciledPullRequestFailures({
        organizationId: input.organizationId,
        repositoryId: context.repositoryId,
        repositoryFullName: input.repositoryFullName,
        pullRequestNumbers: targeted.targetNumbers,
        result: targeted.result,
        provenance: context.authorityProvenance,
      });
    } catch (error) {
      log.warn(`${RECONCILE_LOG_PREFIX} failed to write PR failure records`, {
        organizationId: input.organizationId,
        repositoryFullName: input.repositoryFullName,
        error: parseError(error),
      });
    }
    await recordSyncClientNoAccessIfRepoDenied(
      context.client,
      targeted.result.status,
      {
        logPrefix: RECONCILE_LOG_PREFIX,
        organizationId: input.organizationId,
        repositoryFullName: input.repositoryFullName,
      }
    );
    await persistFailure(input, context.now, targeted.result.status);
    return outcome(input, ReconcileRepoStatus.Failed, { tier: context.tier });
  }
  if (targeted.providerRead) {
    await context.client.recordRepoAccess(GitHubSyncRepoAccessOutcome.Ok);
  }
  await persistState(input, {
    tier: context.tier,
    cursor: null,
    deferredReason: null,
    resetFailures: true,
    now: context.now,
  });
  return {
    repositoryFullName: input.repositoryFullName,
    status: ReconcileRepoStatus.Swept,
    tier: context.tier,
    writtenCount: targeted.writtenCount,
    deferredReason: null,
  };
}

async function handleDenial(
  input: ReconcileRepoInput,
  reason: GitHubAccessDenialReason,
  ctx: { owner: string; repo: string; repositoryId: string | null; now: Date }
): Promise<ReconcileRepoOutcome> {
  if (reason === GitHubAccessDenialReason.BudgetDeferred) {
    await persistState(input, {
      deferredReason: GitHubRepoSyncDeferralReason.Budget,
      now: ctx.now,
    });
    await reportGitHubDeliveryCoverageTick({
      ...input,
      repositoryId: ctx.repositoryId,
      status: ReconcileRepoStatus.Deferred,
      tier: GitHubRepoSyncTier.UserToken,
      writtenCount: 0,
      deferredReason: GitHubRepoSyncDeferralReason.Budget,
      resultReason: reason,
      fetchFailureCount: 0,
      targetFetchFailureWriteCount: 0,
      budgetDeferralCount: 1,
      now: ctx.now,
    });
    return outcome(input, ReconcileRepoStatus.Deferred, {
      deferredReason: GitHubRepoSyncDeferralReason.Budget,
    });
  }
  if (reason === GitHubAccessDenialReason.Contention) {
    await persistState(input, {
      deferredReason: GitHubRepoSyncDeferralReason.Contention,
      now: ctx.now,
    });
    await reportGitHubDeliveryCoverageTick({
      ...input,
      repositoryId: ctx.repositoryId,
      status: ReconcileRepoStatus.Deferred,
      tier: GitHubRepoSyncTier.UserToken,
      writtenCount: 0,
      deferredReason: GitHubRepoSyncDeferralReason.Contention,
      resultReason: reason,
      fetchFailureCount: 0,
      targetFetchFailureWriteCount: 0,
      budgetDeferralCount: 0,
      now: ctx.now,
    });
    return outcome(input, ReconcileRepoStatus.Deferred, {
      deferredReason: GitHubRepoSyncDeferralReason.Contention,
    });
  }
  if (
    reason === GitHubAccessDenialReason.RateLimited ||
    reason === GitHubAccessDenialReason.Unavailable
  ) {
    await persistFailure(input, ctx.now, reason);
    await reportGitHubDeliveryCoverageTick({
      ...input,
      repositoryId: ctx.repositoryId,
      status: ReconcileRepoStatus.Failed,
      writtenCount: 0,
      deferredReason: null,
      resultReason: reason,
      fetchFailureCount: 0,
      targetFetchFailureWriteCount: 0,
      budgetDeferralCount: 0,
      now: ctx.now,
    });
    return outcome(input, ReconcileRepoStatus.Failed, {});
  }
  const tier = await classifyRepoSyncTier({
    organizationId: input.organizationId,
    owner: ctx.owner,
    repo: ctx.repo,
    now: ctx.now,
  });
  await persistState(input, {
    tier,
    deferredReason: null,
    resetFailures: true,
    now: ctx.now,
  });
  await reportGitHubDeliveryCoverageTick({
    ...input,
    repositoryId: ctx.repositoryId,
    status: ReconcileRepoStatus.Reclassified,
    tier,
    writtenCount: 0,
    deferredReason: null,
    resultReason: reason,
    fetchFailureCount: 0,
    targetFetchFailureWriteCount: 0,
    budgetDeferralCount: 0,
    now: ctx.now,
  });
  return outcome(input, ReconcileRepoStatus.Reclassified, { tier });
}

async function applyFetchedPullRequests(
  pullRequests: GitHubReadModelPullRequest[],
  watermark: Date | null,
  forcedNumbers: Set<number>,
  draining: boolean,
  context: ReconcileWriteContext
): Promise<{ writtenCount: number; newestUpdatedAt: Date | null }> {
  let writtenCount = 0;
  let newestUpdatedAt: Date | null = null;
  const selected: GitHubReadModelPullRequest[] = [];
  for (const pullRequest of pullRequests) {
    const updatedAt = pullRequest.updatedAt
      ? new Date(pullRequest.updatedAt)
      : null;
    newestUpdatedAt = maxDate(newestUpdatedAt, updatedAt);
    const isFresh = !watermark || (updatedAt !== null && updatedAt > watermark);
    const isForced = forcedNumbers.has(pullRequest.number);
    if (draining || isFresh || isForced) {
      selected.push(pullRequest);
    }
  }
  const detailTargets = await resolveReconcileTargets(
    selected.map((pullRequest) => pullRequest.number),
    context
  );
  for (const pullRequest of selected) {
    const wrote = await writeReconciledPullRequest(pullRequest, {
      organizationId: context.organizationId,
      repositoryId: context.repositoryId,
      repositoryFullName: context.repositoryFullName,
      credentialKind: context.credentialKind,
      credentialOwnerId: context.credentialOwnerId,
      now: context.now,
      detailTargets,
    });
    if (wrote) {
      writtenCount += 1;
    }
  }
  return { writtenCount, newestUpdatedAt };
}

async function selectSelfHealTargets(
  organizationId: string,
  repositoryId: string | null,
  repositoryFullName: string,
  now: Date
): Promise<number[]> {
  const repoScope = repositoryId
    ? { repositoryId }
    : {
        repositoryId: null,
        repositoryFullName: normalizeRepoFullName(repositoryFullName),
      };
  const staleBefore = new Date(now.getTime() - RECONCILE_SELF_HEAL_DEBOUNCE_MS);
  const rows = await withDb((db) =>
    db.pullRequestDetail.findMany({
      where: {
        organizationId,
        isCurrent: true,
        ...repoScope,
        OR: [{ mergedAt: { not: null } }, { closedAt: { not: null } }],
        AND: [
          {
            OR: [
              { additions: null },
              { deletions: null },
              { changedFiles: null },
            ],
          },
          {
            OR: [
              { lastRefreshAttemptAt: null },
              { lastRefreshAttemptAt: { lt: staleBefore } },
            ],
          },
        ],
      },
      select: { number: true },
      orderBy: { githubUpdatedAt: { sort: "desc", nulls: "last" } },
      take: RECONCILE_SELF_HEAL_BATCH,
    })
  );
  return rows.map((row) => row.number);
}

async function stampRefreshAttempts(
  organizationId: string,
  repositoryId: string | null,
  repositoryFullName: string,
  numbers: number[],
  now: Date
): Promise<void> {
  if (numbers.length === 0) {
    return;
  }
  const repoScope = repositoryId
    ? { repositoryId }
    : {
        repositoryId: null,
        repositoryFullName: normalizeRepoFullName(repositoryFullName),
      };
  await withDb((db) =>
    db.pullRequestDetail.updateMany({
      where: { organizationId, ...repoScope, number: { in: numbers } },
      data: { lastRefreshAttemptAt: now },
    })
  );
}

type PersistStateUpdate = {
  tier?: GitHubRepoSyncTier;
  watermark?: Date | null;
  cursor?: string | null;
  deferredReason?: GitHubRepoSyncDeferralReason | null;
  resetFailures?: boolean;
  now: Date;
};

async function persistState(
  input: ReconcileRepoInput,
  update: PersistStateUpdate
): Promise<void> {
  await withDb((db) =>
    db.gitHubRepoSyncState.updateMany({
      where: {
        organizationId: input.organizationId,
        repositoryFullName: input.repositoryFullName,
      },
      data: {
        lastSweptAt: update.now,
        deferredReason: update.deferredReason ?? null,
        tier: update.tier,
        lastTierEvaluatedAt: update.tier === undefined ? undefined : update.now,
        watermark: update.watermark,
        cursor: update.cursor,
        consecutiveFailureCount: update.resetFailures ? 0 : undefined,
        nextRetryAt: update.resetFailures ? null : undefined,
      },
    })
  );
}

export type FailureSettlementTarget = {
  organizationId: string;
  repositoryFullName: string;
  consecutiveFailureCount: number;
};

export type GitHubRepoSyncFailureReason =
  | Exclude<
      GitHubProviderResultStatus,
      typeof GitHubProviderResultStatus.Success
    >
  | GitHubAccessDenialReason
  | typeof RECONCILE_UNEXPECTED_FAILURE_REASON;

export const RECONCILE_UNEXPECTED_FAILURE_REASON = "unexpected_error";

export async function persistFailureSettlement(
  target: FailureSettlementTarget,
  now: Date,
  options: { stampSwept: boolean; reason: GitHubRepoSyncFailureReason }
): Promise<void> {
  const newCount = target.consecutiveFailureCount + 1;
  const nextRetryAt = computeNextRetryAt(newCount, now);
  await withDb((db) =>
    db.gitHubRepoSyncState.updateMany({
      where: {
        organizationId: target.organizationId,
        repositoryFullName: target.repositoryFullName,
        consecutiveFailureCount: target.consecutiveFailureCount,
      },
      data: {
        lastSweptAt: options.stampSwept ? now : undefined,
        consecutiveFailureCount: newCount,
        nextRetryAt,
      },
    })
  );
  log.warn(`${RECONCILE_LOG_PREFIX} repo sweep failed`, {
    organizationId: target.organizationId,
    repositoryFullName: target.repositoryFullName,
    reason: options.reason,
    consecutiveFailureCount: newCount,
    nextRetryAt: nextRetryAt.toISOString(),
    atBackoffCeiling: nextRetryAt.getTime() - now.getTime() >= BACKOFF_MAX_MS,
  });
}

async function persistFailure(
  input: ReconcileRepoInput,
  now: Date,
  reason: GitHubRepoSyncFailureReason
): Promise<void> {
  await persistFailureSettlement(input, now, { stampSwept: true, reason });
}
function pageEntirelyNewerThan(
  pullRequests: GitHubReadModelPullRequest[],
  watermark: Date | null
): boolean {
  if (watermark === null) {
    return true;
  }
  return pullRequests.every(
    (pr) => pr.updatedAt !== null && new Date(pr.updatedAt) > watermark
  );
}

function maxDate(a: Date | null, b: Date | null): Date | null {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return a.getTime() >= b.getTime() ? a : b;
}

function outcome(
  input: ReconcileRepoInput,
  status: ReconcileRepoStatusType,
  overrides: {
    tier?: GitHubRepoSyncTier;
    deferredReason?: GitHubRepoSyncDeferralReason | null;
  }
): ReconcileRepoOutcome {
  return {
    repositoryFullName: input.repositoryFullName,
    status,
    tier: overrides.tier,
    writtenCount: 0,
    deferredReason: overrides.deferredReason ?? null,
  };
}

type ReconcileWriteContext = {
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  credentialKind: GitHubCredentialKind;
  credentialOwnerId: string | null;
  now: Date;
};

type ByNumberRefreshInput = {
  owner: string;
  repo: string;
  numbers: number[];
  input: ReconcileRepoInput;
  repositoryId: string | null;
  provenance: RepositoryDefaultProvenance;
  observationContext: GitHubRepositoryDefaultObservationContext;
  writeContext: ReconcileWriteContext;
  now: Date;
};

async function refreshTargetsByNumber(
  client: GitHubSyncClient,
  target: ByNumberRefreshInput
): Promise<number> {
  if (target.numbers.length === 0) {
    return 0;
  }
  const observations: GitHubBundledPullRequestsObservation[] = [];
  const result = await queryPullRequestsByNumberWithProviderResult(
    client.octokit,
    target.owner,
    target.repo,
    target.numbers,
    (observation) => observations.push(observation),
    target.observationContext
  );
  await recordSyncClientRateLimits(client, observations, {
    logPrefix: RECONCILE_LOG_PREFIX,
    organizationId: target.input.organizationId,
    repositoryFullName: target.input.repositoryFullName,
  });
  if (result.status !== GitHubProviderResultStatus.Success) {
    try {
      await writeReconciledPullRequestFailures({
        organizationId: target.input.organizationId,
        repositoryId: target.repositoryId,
        repositoryFullName: target.input.repositoryFullName,
        pullRequestNumbers: target.numbers,
        result,
        provenance: target.provenance,
      });
    } catch (error) {
      log.warn(`${RECONCILE_LOG_PREFIX} failed to write PR failure records`, {
        organizationId: target.input.organizationId,
        repositoryFullName: target.input.repositoryFullName,
        error: parseError(error),
      });
    }
    return 0;
  }
  const written = await applyFetchedPullRequests(
    result.value.pullRequests,
    target.input.watermark,
    new Set(target.numbers),
    false,
    target.writeContext
  );
  await stampRefreshAttempts(
    target.input.organizationId,
    target.repositoryId,
    target.input.repositoryFullName,
    target.numbers,
    target.now
  );
  return written.writtenCount;
}
