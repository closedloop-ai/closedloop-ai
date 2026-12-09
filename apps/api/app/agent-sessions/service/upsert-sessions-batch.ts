import type { DesktopAgentSessionsPayload } from "@repo/api/src/types/agent-session";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { type TransactionClient, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { BranchOwnerAssignment } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { frustrationSettingService } from "@/app/settings/frustration-setting-service";
import {
  HeldRevisionRequiresRowLevelAckError,
  SessionTimestampOutOfRangeError,
} from "@/lib/desktop-agent-sessions-errors";
import { recordObservedRepositories } from "@/lib/github/observed-repository-store";
import { dispatchOwnershipNotifications } from "@/lib/ownership-notifications";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import {
  countStrippedTilings,
  reportStrippedTilings,
} from "./activity-tiling-strip";
import { resolveArtifactSlugMap } from "./artifact-links/slug-links";
import {
  enqueueAllocationInvalidationsOnce,
  keepAllocationInvalidationsIfCommitted,
} from "./attribution/allocation-invalidation-sink";
import { deriveCommittedImplementationEvidence } from "./attribution/derive-committed-implementation-evidence";
import { projectCommittedAllocationsAfterBatch } from "./attribution/project-committed-allocations-after-batch";
import {
  collectPostCommitSession,
  collectPostCommitSessions,
} from "./attribution/session-evidence-links";
import { settleCommittedSessionEvidence } from "./attribution/settle-committed-session-evidence";
import {
  countDegradedMetadataSessions,
  reportDegradedMetadata,
} from "./degraded-metadata-merge";
import {
  stampIngestSyncWatermark,
  stampIngestWatermarkAfterFailedBatch,
} from "./ingest-sync-stamp";
import {
  AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
  AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
  resolveSessionIngestSliceBudget,
  type SessionIngestSliceBudget,
  SessionIngestWorkBudget,
} from "./ingest-work-budget";
import { reportAbandonedMonitoredActivityHolds } from "./monitored-activity-hold-ceiling";
import { reportMonitoredActivityCollisions } from "./monitored-session-activity-collisions";
import {
  emptyMonitoredActivityOutcomeCounts,
  type MonitoredActivityCollisionReport,
  MonitoredActivityOutcome,
  type MonitoredActivityOutcomeCounts,
  monitoredActivityCandidateCount,
} from "./monitored-session-activity-persistence";
import type { UpsertSessionsContext } from "./records";
import { reportRowLevelAckNotRequested } from "./row-level-ack-contract-telemetry";
import { reportSessionBatchIndexKeyProjections } from "./session-batch-index-key-telemetry";
import {
  isSliceDeadlineFailure,
  reportLegacyBatchDeadlineFailure,
  reportSessionIngestDeadlineExceeded,
} from "./session-ingest-deadline-report";
import {
  createSessionOmissionTally,
  reportSessionOmissions,
  resolveOmissionCause,
  SessionOmissionCause,
} from "./session-omission-report";
import type { UpsertSessionSliceResult } from "./session-slice-result";
import { SessionSyncMetric } from "./session-sync-metrics";
import { createStatusFoldTally } from "./status-fold-telemetry";
import { upsertSessionSlice } from "./upsert-session-slice";
import {
  foldDroppedUsageBuckets,
  foldUnstorableCounters,
  reportDroppedUsageBuckets,
  reportUnstorableCounters,
} from "./upsert-sessions-batch-drop-tallies";
import {
  resolveSessionWireDataRevisionDisposition,
  type SentinelHoldReason,
  SessionGateHoldReason,
  type SessionHoldReason,
  WireDataRevisionSkipReason,
} from "./wire-data-revision";

export const MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST = 500;
export async function upsertSessionsBatch(
  context: UpsertSessionsContext,
  payload: DesktopAgentSessionsPayload,
  options: UpsertSessionsBatchOptions = {}
): Promise<{ persistedSessionIds: string[] }> {
  const readNowMs = options.readNowMs ?? Date.now;
  const startedAtMs = readNowMs();
  const syncTimestamp = new Date();

  const includeFrustration =
    await frustrationSettingService.isFrustrationEnabled(
      context.organizationId
    );

  let batchSucceeded = false;
  let allocationEnqueueFailure: { error: unknown } | null = null;
  const persistedSessionIds: string[] = [];
  let persistedSessionCount = 0;
  const committedSessionIds: string[] = [];
  const rowLevelAck = payload.wantsAcceptedSessionIds === true;
  reportRowLevelAckNotRequested(context, rowLevelAck, payload.sessions.length);
  assertHoldExpressible(rowLevelAck, payload.sessions);
  let attemptedSessionCount = 0;
  let runtimeBudgetExhausted = false;
  const sliceFailures: SliceFailure[] = [];
  const statusFoldTally = createStatusFoldTally();
  const monitoredActivityOutcomeCounts = emptyMonitoredActivityOutcomeCounts();
  const monitoredActivityCollisionReports: MonitoredActivityCollisionReport[] =
    [];
  const heldRevisionCounts: Record<SentinelHoldReason, number> = {
    [WireDataRevisionSkipReason.RevisionPending]: 0,
    [WireDataRevisionSkipReason.RevisionTooNew]: 0,
    [SessionGateHoldReason.SequenceAssembling]: 0,
  };
  const omissionTally = createSessionOmissionTally();
  const observedRepositoryCounts = new Map<string, number>();
  const observedRepositoryDropped = new Set<string>();
  let indexKeyProjections = 0;
  const droppedUsageTally = { count: 0, keys: new Set<string>() };
  const evidenceLinksSessionIds: string[] = [];
  const evidenceBindingSessionIds: string[] = [];
  const implementationEvidenceSessionIds: string[] = [];
  const allocationProjectionSessionIds: string[] = [];
  const unstorableCounterTally = {
    count: 0,
    fields: new Set<string>(),
    sessionIds: [] as string[],
  };
  try {
    const slugMap = await withDb(async (db) => {
      const target = await db.computeTarget.findFirst({
        where: {
          id: context.computeTargetId,
          organizationId: context.organizationId,
        },
        select: {
          id: true,
        },
      });
      if (!target) {
        throw new Error("compute_target_not_found");
      }

      return await resolveArtifactSlugMap(
        db,
        context.organizationId,
        payload.sessions
      );
    });

    for (const session of payload.sessions) {
      const sliceBudget = resolveSliceBudget({
        attemptedSessionCount,
        readNowMs,
        rowLevelAck,
        startedAtMs,
      });
      if (sliceBudget.defer) {
        runtimeBudgetExhausted = true;
        break;
      }
      attemptedSessionCount += 1;
      let outcome: UpsertSessionSliceResult;
      try {
        outcome = await upsertSliceInShape(
          options.recordSessionWrite,
          {
            context,
            dataSyncLevel: payload.dataSyncLevel,
            includeFrustration,
            rowLevelAck,
            session,
            slugMap,
            syncTimestamp,
          },
          {
            timeout: sliceBudget.transactionTimeoutMs,
            maxWait: AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
          }
        );
      } catch (error) {
        if (!rowLevelAck) {
          reportLegacyBatchDeadlineFailure(
            context,
            error,
            session.externalSessionId
          );
          throw error;
        }
        sliceFailures.push({
          error,
          externalSessionId: session.externalSessionId,
        });
        omissionTally.record(
          session.externalSessionId,
          SessionOmissionCause.SliceThrew
        );
        continue;
      }
      const { persisted, retryRequired } = outcome;
      omissionTally.record(
        session.externalSessionId,
        resolveOmissionCause(outcome)
      );
      indexKeyProjections += outcome.indexKeyProjections;
      foldDroppedUsageBuckets(
        droppedUsageTally,
        outcome.droppedOverflowUsageBuckets
      );
      foldUnstorableCounters(
        unstorableCounterTally,
        outcome.unstorableCounterFields,
        session.externalSessionId
      );
      recordHeldRevision(heldRevisionCounts, outcome.heldRevisionReason);
      collectPostCommitSession(
        evidenceLinksSessionIds,
        outcome.evidenceLinksSessionId
      );
      collectPostCommitSession(
        implementationEvidenceSessionIds,
        outcome.implementationEvidenceSessionId
      );
      collectPostCommitSession(
        allocationProjectionSessionIds,
        outcome.allocationProjectionSessionId
      );
      collectPostCommitSessions(
        evidenceBindingSessionIds,
        outcome.evidenceBindingSessionIds
      );
      if (persisted) {
        persistedSessionCount += 1;
        committedSessionIds.push(session.externalSessionId);
      }
      if (persisted && !retryRequired) {
        persistedSessionIds.push(session.externalSessionId);
      }
      statusFoldTally.record(outcome);
      foldObservedRepositories(
        {
          counts: observedRepositoryCounts,
          dropped: observedRepositoryDropped,
        },
        outcome.observedRepositoryFullNames
      );
      mergeMonitoredActivityOutcomeCounts(
        monitoredActivityOutcomeCounts,
        outcome.monitoredActivityOutcomeCounts ??
          emptyMonitoredActivityOutcomeCounts()
      );
      collectMonitoredActivityCollisionReports(
        monitoredActivityCollisionReports,
        outcome
      );
    }

    settleSliceFailures(context, sliceFailures, attemptedSessionCount);

    batchSucceeded = true;
  } finally {
    statusFoldTally.emit(context);
    emitMonitoredActivityOutcomeCounts(context, monitoredActivityOutcomeCounts);
    reportMonitoredActivityCollisions(
      context.organizationId,
      monitoredActivityCollisionReports
    );
    emitHeldRevisionCounts(context, heldRevisionCounts);
    reportRuntimeBudgetDeferral(context, {
      attemptedSessionCount,
      runtimeBudgetExhausted,
      sentSessionCount: payload.sessions.length,
    });
    reportSessionBatchIndexKeyProjections(context, indexKeyProjections);
    reportDroppedUsageBuckets(context, droppedUsageTally);
    reportUnstorableCounters(context, unstorableCounterTally);
    if (batchSucceeded) {
      await withDb((db) =>
        stampIngestSyncWatermark(db, {
          computeTargetId: context.computeTargetId,
          persistedSessionCount,
          syncTimestamp,
          succeeded: true,
          emptyBatch: payload.sessions.length === 0,
        })
      );
    } else {
      await stampIngestWatermarkAfterFailedBatch({
        computeTargetId: context.computeTargetId,
        persistedSessionCount,
        syncTimestamp,
        emptyBatch: payload.sessions.length === 0,
      });
    }
    reportSessionOmissions(context, omissionTally, {
      attemptedSessionCount,
      batchSucceeded,
      persistedSessionIds,
      rowLevelAck,
      sessions: payload.sessions,
    });
    await flushObservedRepositories(context, {
      counts: observedRepositoryCounts,
      dropped: observedRepositoryDropped,
      now: syncTimestamp,
    });
    const implementationPendingSessionIds =
      await deriveCommittedImplementationEvidence(
        context.organizationId,
        implementationEvidenceSessionIds
      );
    await settleCommittedSessionEvidence(
      context.organizationId,
      evidenceLinksSessionIds,
      evidenceBindingSessionIds
    );
    allocationEnqueueFailure = await projectCommittedAllocationsAfterBatch({
      organizationId: context.organizationId,
      sessionIds: allocationProjectionSessionIds,
      implementationSessionIds: implementationPendingSessionIds,
      batchSucceeded,
    });
    reportStrippedTilings(
      context,
      countStrippedTilings(payload.sessions, committedSessionIds)
    );
    reportDegradedMetadata(
      context,
      countDegradedMetadataSessions(payload.sessions, committedSessionIds)
    );
  }
  if (allocationEnqueueFailure) {
    throw allocationEnqueueFailure.error;
  }
  return { persistedSessionIds };
}

function reportRuntimeBudgetDeferral(
  context: UpsertSessionsContext,
  input: {
    attemptedSessionCount: number;
    runtimeBudgetExhausted: boolean;
    sentSessionCount: number;
  }
): void {
  const deferredSessionCount =
    input.sentSessionCount - input.attemptedSessionCount;
  if (!input.runtimeBudgetExhausted || deferredSessionCount <= 0) {
    return;
  }
  log.warn("Desktop agent session batch deferred a tail to the next request", {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    attemptedSessionCount: input.attemptedSessionCount,
    deferredSessionCount,
    runtimeBudgetMs: SessionIngestWorkBudget.RuntimeMs,
  });
  emitTelemetryMetric({
    metric: SessionSyncMetric.IngestRuntimeBudgetDeferred,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: deferredSessionCount,
    attemptedSessionCount: input.attemptedSessionCount,
  });
}

function settleSliceFailures(
  context: UpsertSessionsContext,
  failures: readonly SliceFailure[],
  attemptedSessionCount: number
): void {
  if (failures.length === 0) {
    return;
  }
  reportSessionIngestDeadlineExceeded(
    context,
    failures
      .filter((failure) => isSliceDeadlineFailure(failure.error))
      .map((failure) => failure.externalSessionId)
  );
  if (failures.length === attemptedSessionCount) {
    throw failures[0].error;
  }
  reportSliceFailures(context, failures);
}

function resolveSliceBudget(input: {
  attemptedSessionCount: number;
  readNowMs: () => number;
  rowLevelAck: boolean;
  startedAtMs: number;
}): SessionIngestSliceBudget {
  if (!input.rowLevelAck || input.attemptedSessionCount === 0) {
    return {
      defer: false,
      transactionTimeoutMs: AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
    };
  }
  return resolveSessionIngestSliceBudget(input.startedAtMs, input.readNowMs());
}

function mergeMonitoredActivityOutcomeCounts(
  target: MonitoredActivityOutcomeCounts,
  source: MonitoredActivityOutcomeCounts
): void {
  for (const outcome of Object.values(MonitoredActivityOutcome)) {
    target[outcome] += source[outcome];
  }
}

function emitMonitoredActivityOutcomeCounts(
  context: UpsertSessionsContext,
  counts: MonitoredActivityOutcomeCounts
): void {
  const total = monitoredActivityCandidateCount(counts);
  if (total === 0) {
    return;
  }
  emitTelemetryMetric({
    metric: SessionSyncMetric.MonitoredActivityOutcomeRecorded,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: total,
    insertedCount: counts[MonitoredActivityOutcome.Inserted],
    replayedCount: counts[MonitoredActivityOutcome.Replayed],
    transportTargetSkippedCount:
      counts[MonitoredActivityOutcome.TransportTargetSkipped],
    targetIntentionallyAbsentCount:
      counts[MonitoredActivityOutcome.TargetIntentionallyAbsent],
    targetRepositoryUnfetchableCount:
      counts[MonitoredActivityOutcome.TargetRepositoryUnfetchable],
    targetRepositoryOutOfScopeCount:
      counts[MonitoredActivityOutcome.TargetRepositoryOutOfScope],
    targetRetryRequiredCount:
      counts[MonitoredActivityOutcome.TargetRetryRequired],
    targetRepositoryIdentityUnknownCount:
      counts[MonitoredActivityOutcome.TargetRepositoryIdentityUnknown],
    targetAuthorityConflictCount:
      counts[MonitoredActivityOutcome.TargetAuthorityConflict],
    targetProviderIdentityAmbiguousCount:
      counts[MonitoredActivityOutcome.TargetProviderIdentityAmbiguous],
    targetNotMaterializedCount:
      counts[MonitoredActivityOutcome.TargetNotMaterialized],
    futureRetryRequiredCount:
      counts[MonitoredActivityOutcome.FutureRetryRequired],
    targetHoldExpiredCount: counts[MonitoredActivityOutcome.TargetHoldExpired],
    targetHoldSettledCount: counts[MonitoredActivityOutcome.TargetHoldSettled],
  });
  reportAbandonedMonitoredActivityHolds(
    context,
    counts[MonitoredActivityOutcome.TargetHoldExpired]
  );
  const collisionCount =
    counts[MonitoredActivityOutcome.EventIdCollisionStored] +
    counts[MonitoredActivityOutcome.LegacyAliasSkipped];
  if (collisionCount > 0) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.MonitoredActivityCollisionHandled,
      organizationId: context.organizationId,
      computeTargetId: context.computeTargetId,
      count: collisionCount,
      eventIdCollisionStoredCount:
        counts[MonitoredActivityOutcome.EventIdCollisionStored],
      legacyAliasSkippedCount:
        counts[MonitoredActivityOutcome.LegacyAliasSkipped],
    });
  }
}

function assertHoldExpressible(
  rowLevelAck: boolean,
  sessions: DesktopAgentSessionsPayload["sessions"]
): void {
  if (rowLevelAck) {
    return;
  }
  for (const session of sessions) {
    if (resolveSessionWireDataRevisionDisposition(session).kind === "skip") {
      throw new HeldRevisionRequiresRowLevelAckError();
    }
  }
}

function recordHeldRevision(
  counts: Record<SentinelHoldReason, number>,
  reason: SessionHoldReason | null | undefined
): void {
  if (!reason || reason === SessionGateHoldReason.ForeignChunk) {
    return;
  }
  counts[reason] += 1;
}

function emitHeldRevisionCounts(
  context: UpsertSessionsContext,
  counts: Record<SentinelHoldReason, number>
): void {
  for (const [reason, count] of Object.entries(counts)) {
    if (count === 0) {
      continue;
    }
    emitTelemetryMetric({
      metric: SessionSyncMetric.SentinelRevisionHeld,
      organizationId: context.organizationId,
      computeTargetId: context.computeTargetId,
      reason,
      count,
    });
  }
}

type SliceFailure = {
  error: unknown;
  externalSessionId: string;
};

const SLICE_FAILURE_LOG_SAMPLE = 5;

function reportSliceFailures(
  context: UpsertSessionsContext,
  failures: readonly SliceFailure[]
): void {
  log.error("Desktop agent session slices failed", {
    computeTargetId: context.computeTargetId,
    organizationId: context.organizationId,
    failedSessionCount: failures.length,
    failures: failures.slice(0, SLICE_FAILURE_LOG_SAMPLE).map((failure) =>
      failure.error instanceof SessionTimestampOutOfRangeError
        ? {
            ...failure,
            field: failure.error.field,
            refusedValue: failure.error.value,
          }
        : failure
    ),
  });
  emitTelemetryMetric({
    metric: SessionSyncMetric.SliceFailed,
    organizationId: context.organizationId,
    count: failures.length,
  });
}

function foldObservedRepositories(
  tally: { counts: Map<string, number>; dropped: Set<string> },
  fullNames: readonly string[]
): void {
  for (const fullName of fullNames) {
    const observed = tally.counts.get(fullName);
    if (
      observed === undefined &&
      tally.counts.size >= MAX_OBSERVED_REPOSITORIES_PER_SYNC_REQUEST
    ) {
      tally.dropped.add(fullName);
      continue;
    }
    tally.counts.set(fullName, (observed ?? 0) + 1);
  }
}

async function flushObservedRepositories(
  context: UpsertSessionsContext,
  input: {
    counts: ReadonlyMap<string, number>;
    dropped: ReadonlySet<string>;
    now: Date;
  }
): Promise<void> {
  if (input.counts.size === 0) {
    return;
  }
  try {
    await recordObservedRepositories({
      organizationId: context.organizationId,
      observations: [...input.counts].map(
        ([repositoryFullName, observedSessionCount]) => ({
          repositoryFullName,
          observedSessionCount,
        })
      ),
      now: input.now,
    });
  } catch (error) {
    log.error("Desktop agent session observed repositories write failed", {
      computeTargetId: context.computeTargetId,
      organizationId: context.organizationId,
      repositoryCount: input.counts.size,
      error: parseError(error),
    });
    emitTelemetryMetric({
      metric: SessionSyncMetric.ObservedRepositoryWriteFailed,
      organizationId: context.organizationId,
      computeTargetId: context.computeTargetId,
      count: 1,
    });
    return;
  }
  emitTelemetryMetric({
    metric: SessionSyncMetric.ObservedRepositoryRecorded,
    organizationId: context.organizationId,
    computeTargetId: context.computeTargetId,
    count: input.counts.size,
    droppedCount: input.dropped.size,
  });
}

export type UpsertSessionsBatchOptions = {
  readNowMs?: () => number;
  recordSessionWrite?: RecordWriteInTransaction<UpsertSessionSliceResult>;
};

async function upsertSliceInShape(
  record: RecordWriteInTransaction<UpsertSessionSliceResult> | undefined,
  slice: Parameters<typeof upsertSessionSlice>[1],
  txOptions: { timeout: number; maxWait: number }
): Promise<UpsertSessionSliceResult> {
  const assignments: BranchOwnerAssignment[] = [];
  const createdIds: string[] = [];
  const collectedSlice = {
    ...slice,
    collectAssigned: (rows: readonly BranchOwnerAssignment[]) =>
      assignments.push(...rows),
    collectCreated: (artifactId: string) => createdIds.push(artifactId),
  };
  const result = await keepAllocationInvalidationsIfCommitted(() =>
    writeInShape(record, {
      unrecorded: () =>
        withDb.tx(async (tx) => {
          await boundSliceStatements(tx, txOptions.timeout);
          return await enqueueAllocationInvalidationsOnce(() =>
            upsertSessionSlice(tx, collectedSlice)
          );
        }, txOptions),
      recorded: (recordWrite) =>
        withDb.tx(async (tx) => {
          await boundSliceStatements(tx, txOptions.timeout);
          return await enqueueAllocationInvalidationsOnce(async () => {
            const written = await upsertSessionSlice(tx, collectedSlice);
            await recordWrite(tx, written);
            return written;
          });
        }, txOptions),
    })
  );
  dispatchOwnershipNotifications(slice.context.organizationId, [
    ...assignments.map((assignment) => ({
      organizationId: slice.context.organizationId,
      artifactId: assignment.artifactId,
      previousAssigneeId: null,
      assigneeId: assignment.assigneeId,
      actorId: null,
      actorKind: NotificationActorKind.External,
    })),
    ...createdIds.map((artifactId) => ({
      organizationId: slice.context.organizationId,
      artifactId,
      previousAssigneeId: null,
      assigneeId: slice.context.userId,
      actorId: slice.context.userId,
      actorKind: NotificationActorKind.User,
      isCreate: true,
    })),
  ]);
  return result;
}

function collectMonitoredActivityCollisionReports(
  target: MonitoredActivityCollisionReport[],
  outcome: UpsertSessionSliceResult
): void {
  target.push(...(outcome.monitoredActivityCollisionReports ?? []));
}

async function boundSliceStatements(
  tx: TransactionClient,
  timeoutMs: number
): Promise<void> {
  await tx.$executeRaw`SELECT set_config('statement_timeout', ${`${timeoutMs}ms`}, true)`;
}
