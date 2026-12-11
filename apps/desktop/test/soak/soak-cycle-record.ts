import type { MockCloudStats } from "./mock-cloud-server";
import {
  BATCH_SCOPED_VIOLATION_ID,
  type ContentViolation,
  ContentViolationKind,
  type ReadBackResponse,
  type RelationCounts,
  zeroRelations,
} from "./soak-cloud-content";
import { loadAvg1 } from "./soak-support";
import type {
  CloudContentSummary,
  CloudDeliverySummary,
  CycleContext,
  CycleRecord,
  CycleState,
  Mode,
  OutboxDepths,
  PageReadStats,
} from "./soak-types";

const VIOLATION_SAMPLE_SIZE = 10;

export function buildCycleRecord(
  context: CycleContext,
  state: CycleState,
  final: {
    startedAt: string;
    loadAvgStart: number;
    endDepths: OutboxDepths;
    readBack: ReadBackResponse | null;
  }
): CycleRecord {
  const { options, workspace } = context;
  const stats = context.mock.stats();
  const delivery = summarizeCloudDelivery(
    stats,
    workspace.baseline,
    workspace.localSessionIds,
    options.mode
  );
  const content = summarizeCloudContent(
    final.readBack,
    delivery.syncedSet,
    workspace.localSessionsWithEvents,
    stats
  );
  const oomSignatures = [
    ...new Set(state.oomHitSets.flatMap((hits) => [...hits])),
  ];
  const durationMs = Date.now() - context.startMs;
  const invariants = evaluateInvariants(
    state,
    delivery,
    content,
    options.mode,
    oomSignatures
  );
  appendInvariantFailReasons(state, delivery, content, invariants);

  const syncedInWindow = delivery.syncedSet.size;
  return {
    cycle: context.cycleIndex,
    mode: options.mode,
    startedAt: final.startedAt,
    endedAt: new Date().toISOString(),
    durationMs,
    loadAvgStart: final.loadAvgStart,
    loadAvgEnd: loadAvg1(),
    outboxStart: workspace.startDepths.pending,
    outboxEnd: final.endDepths.pending,
    outboxDeadLetteredEnd: final.endDepths.deadLettered,
    invocationOutboxStart: workspace.startDepths.invocationPending,
    invocationOutboxEnd: final.endDepths.invocationPending,
    baselineSessionCount: workspace.baseline.length,
    localSessionCount: workspace.localSessionIds.length,
    syncedSessionCount: delivery.syncedSet.size,
    lostSessionCount: delivery.lost.length,
    lostSessionSample: delivery.lost.slice(0, 10),
    extraSyncedCount: delivery.extraSynced.length,
    unknownSyncedSample: delivery.extraSynced.slice(0, 10),
    backfilledSyncedCount: delivery.backfilled.length,
    rawSessionReceives: stats.rawSessionReceives,
    resendWaste: delivery.resendWaste,
    maxReceivesForOneSession: delivery.maxReceives,
    redeliveredSessionCount: delivery.redeliveredSessionCount,
    staleRevisionDeliveryCount: delivery.staleRevisionDeliveries.length,
    staleRevisionDeliverySample: delivery.staleRevisionDeliveries.slice(0, 10),
    unrevisionedDeliveryCount: delivery.unrevisionedDeliveryCount,
    gzipBatches: stats.gzipBatches,
    identityBatches: stats.identityBatches,
    helloCount: stats.helloCount,
    refreshCount: stats.refreshCount,
    invocationPartReceives: stats.invocationPartReceives,
    componentBatchReceives: stats.componentBatchReceives,
    unknownPaths: stats.unknownPaths,
    incompleteChunkSessions: stats.incompleteChunkSessions.slice(0, 10),
    dbHostKills: state.dbHostKills,
    dbHostRecovered: state.dbHostRecovered,
    appKills: state.appKills,
    appRelaunched: state.appRelaunched,
    oomSignatures,
    unexpectedAppExit: state.unexpectedAppExit,
    monotonicViolations: state.monotonicViolations.slice(0, 20),
    drainCompleted: state.drainCompleted,
    sessionsSyncedPerMinute:
      durationMs > 0
        ? Number(((syncedInWindow / durationMs) * 60_000).toFixed(1))
        : null,
    pageReads: {
      ok: state.pageReads.ok,
      errors: state.pageReads.errors,
      timeouts: state.pageReads.timeouts,
      empty: state.pageReads.empty,
      short: state.pageReads.short,
      expectedTotal: state.pageReads.expectedTotal,
      shortestTotal: state.pageReads.shortestTotal,
      p50Ms: percentile(state.pageReads.latenciesMs, 0.5),
      maxMs: state.pageReads.latenciesMs.length
        ? Math.max(...state.pageReads.latenciesMs)
        : null,
      rendererP50Ms: percentile(state.pageReads.rendererLatenciesMs, 0.5),
      rendererMaxMs: state.pageReads.rendererLatenciesMs.length
        ? Math.max(...state.pageReads.rendererLatenciesMs)
        : null,
      dispatchP50Ms: percentile(state.pageReads.dispatchLatenciesMs, 0.5),
      dispatchMaxMs: state.pageReads.dispatchLatenciesMs.length
        ? Math.max(...state.pageReads.dispatchLatenciesMs)
        : null,
      dispatchMeasured: state.pageReads.dispatchLatenciesMs.length,
      dispatchUnmeasured: state.pageReads.dispatchUnmeasured,
      timeoutDispatchP50Ms: percentile(
        state.pageReads.timeoutDispatchLatenciesMs,
        0.5
      ),
      timeoutDispatchMaxMs: state.pageReads.timeoutDispatchLatenciesMs.length
        ? Math.max(...state.pageReads.timeoutDispatchLatenciesMs)
        : null,
      timeoutDispatchMeasured:
        state.pageReads.timeoutDispatchLatenciesMs.length,
      timeoutDispatchUnmeasured: state.pageReads.timeoutDispatchUnmeasured,
      timeoutPhases: { ...state.pageReads.timeoutPhases },
    },
    content: {
      deliveredSessions: content.deliveredSessions,
      relationTotals: content.relationTotals,
      violationCount: content.violationCount,
      violationSample: content.violations
        .slice(0, VIOLATION_SAMPLE_SIZE)
        .map(
          (violation) =>
            `${violation.kind}:${violation.externalSessionId}:${violation.detail}`
        ),
      relationDropSessions: content.relationDropSessions.slice(
        0,
        VIOLATION_SAMPLE_SIZE
      ),
      readBackSessions: content.readBackSessions,
      readBackComplete: content.readBackComplete,
      readBackSampleBodies: content.readBackSampleBodies,
      readBackSampleBytes: content.readBackSampleBytes,
      readBackSampleTruncated: content.readBackSampleTruncated,
    },
    invariants,
    failReasons: state.failReasons,
    notes: state.notes,
  };
}

function describeMs(value: number | null): string {
  return value === null ? "n/a" : `${value}ms`;
}

function describeDispatchCoverage(pageReads: PageReadStats): string {
  const measured = pageReads.timeoutDispatchLatenciesMs.length;
  const value = describeMs(
    percentile(pageReads.timeoutDispatchLatenciesMs, 0.5)
  );
  if (measured === pageReads.timeouts) {
    return value;
  }
  return `${value} (${measured}/${pageReads.timeouts} measured)`;
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

function summarizeCloudDelivery(
  stats: MockCloudStats,
  baseline: string[],
  localSessionIds: string[],
  mode: Mode
): CloudDeliverySummary {
  const baselineSet = new Set(baseline);
  const localSet = new Set(localSessionIds);
  const syncedSet = new Set(stats.syncedSessionIds);
  const lost = baseline.filter((id) => !syncedSet.has(id));
  const outsideBaseline = stats.syncedSessionIds.filter(
    (id) => !baselineSet.has(id)
  );
  const backfilled = outsideBaseline.filter((id) => localSet.has(id));
  const extraSynced = outsideBaseline.filter((id) => !localSet.has(id));
  const maxReceives = Math.max(0, ...Object.values(stats.receivesBySession));
  const cleanDupSessions =
    mode === "clean"
      ? Object.entries(stats.deliveriesBySessionRevision).filter(
          ([, count]) => count > 1
        )
      : [];
  const redeliveredSessions = Object.values(stats.deliveriesBySession).filter(
    (count) => count > 1
  );
  return {
    syncedSet,
    lost,
    extraSynced,
    backfilled,
    maxReceives,
    resendWaste: stats.rawSessionReceives - stats.deliveredReceiveUnits,
    cleanDupSessions,
    redeliveredSessionCount: redeliveredSessions.length,
    staleRevisionDeliveries: stats.staleRevisionDeliveries,
    unrevisionedDeliveryCount: Object.values(
      stats.unrevisionedDeliveriesBySession
    ).reduce((total, count) => total + count, 0),
  };
}

function summarizeCloudContent(
  readBack: ReadBackResponse | null,
  syncedSet: Set<string>,
  localSessionsWithEvents: string[],
  stats: MockCloudStats
): CloudContentSummary {
  const relationTotals = zeroRelations();
  const violations: ContentViolation[] = [];
  for (const version of stats.unexpectedSchemaVersions) {
    violations.push({
      externalSessionId: BATCH_SCOPED_VIOLATION_ID,
      kind: ContentViolationKind.SchemaVersionMismatch,
      detail: `batch declared schemaVersion ${version}`,
    });
  }
  if (stats.batchesMissingSchemaVersion > 0) {
    violations.push({
      externalSessionId: BATCH_SCOPED_VIOLATION_ID,
      kind: ContentViolationKind.SchemaVersionMismatch,
      detail: `${stats.batchesMissingSchemaVersion} batch(es) declared no usable schemaVersion`,
    });
  }
  if (!readBack) {
    return {
      deliveredSessions: 0,
      relationTotals,
      violations,
      violationCount: violations.length,
      relationDropSessions: [],
      readBackSessions: 0,
      readBackComplete: false,
      readBackSampleBodies: 0,
      readBackSampleBytes: 0,
      readBackSampleTruncated: false,
    };
  }
  const reportedViolations = Array.isArray(readBack.violations)
    ? readBack.violations
    : [];
  const reportedViolationCount =
    typeof readBack.violationCount === "number"
      ? readBack.violationCount
      : reportedViolations.length;
  violations.push(...reportedViolations);
  const withEvents = new Set(localSessionsWithEvents);
  const returned = new Set<string>();
  const relationDropSessions: string[] = [];
  for (const entry of readBack.index) {
    returned.add(entry.externalSessionId);
    for (const [relation, count] of Object.entries(entry.relations)) {
      const key = relation as keyof RelationCounts;
      relationTotals[key] += count;
    }
    if (
      entry.relations.events === 0 &&
      withEvents.has(entry.externalSessionId)
    ) {
      relationDropSessions.push(entry.externalSessionId);
    }
  }
  const missingFromReadBack = [...syncedSet].filter((id) => !returned.has(id));
  for (const id of missingFromReadBack) {
    violations.push({
      externalSessionId: id,
      kind: ContentViolationKind.MissingFromReadBack,
      detail: "delivered but absent from the read-back corpus",
    });
  }
  return {
    deliveredSessions: readBack.index.length,
    relationTotals,
    violations,
    violationCount:
      violations.length - reportedViolations.length + reportedViolationCount,
    relationDropSessions,
    readBackSessions: returned.size,
    readBackComplete: missingFromReadBack.length === 0 && syncedSet.size > 0,
    readBackSampleBodies: readBack.sample.length,
    readBackSampleBytes: readBack.sampleBytes,
    readBackSampleTruncated: readBack.sampleTruncated === true,
  };
}

function evaluateInvariants(
  state: CycleState,
  delivery: CloudDeliverySummary,
  content: CloudContentSummary,
  mode: Mode,
  oomSignatures: string[]
): CycleRecord["invariants"] {
  return {
    noOom: oomSignatures.length === 0 && !state.unexpectedAppExit,
    monotonicDrain:
      state.drainCompleted && state.monotonicViolations.length === 0,
    noLoss: state.drainCompleted ? delivery.lost.length === 0 : false,
    noDup: mode === "clean" ? delivery.cleanDupSessions.length === 0 : true,
    readsAnswer:
      state.pageReads.timeouts === 0 &&
      state.pageReads.errors === 0 &&
      state.pageReads.empty === 0 &&
      state.pageReads.short === 0,
    contentIntact:
      content.readBackComplete &&
      content.violationCount === 0 &&
      content.relationDropSessions.length === 0,
    readBackComplete: content.readBackComplete,
    crashRecovered: resolveCrashRecovered(
      mode,
      state.dbHostRecovered,
      state.appRelaunched
    ),
  };
}

function appendInvariantFailReasons(
  state: CycleState,
  delivery: CloudDeliverySummary,
  content: CloudContentSummary,
  invariants: CycleRecord["invariants"]
): void {
  if (!invariants.noOom) {
    state.failReasons.push("oom_or_unexpected_exit");
  }
  if (
    !(
      state.drainCompleted ||
      state.failReasons.includes("drain_budget_exceeded")
    )
  ) {
    state.failReasons.push("drain_incomplete");
  }
  if (state.monotonicViolations.length > 0) {
    state.failReasons.push(
      `monotonic_violations:${state.monotonicViolations.length}`
    );
  }
  if (state.drainCompleted && delivery.lost.length > 0) {
    state.failReasons.push(`loss:${delivery.lost.length}`);
  }
  if (delivery.extraSynced.length > 0) {
    state.failReasons.push(`extra_synced:${delivery.extraSynced.length}`);
  }
  if (delivery.cleanDupSessions.length > 0) {
    state.failReasons.push(`dup:${delivery.cleanDupSessions.length}`);
  }
  if (delivery.staleRevisionDeliveries.length > 0) {
    state.failReasons.push(
      `stale_revision:${delivery.staleRevisionDeliveries.length}`
    );
  }
  if (delivery.redeliveredSessionCount > 0) {
    state.notes.push(`redelivered:${delivery.redeliveredSessionCount}`);
  }
  if (!invariants.readsAnswer) {
    state.failReasons.push(
      `page_reads: ${state.pageReads.timeouts} timeouts (${state.pageReads.timeoutPhases.preRenderer} pre-renderer ${state.pageReads.timeoutPhases.inRenderer} in-renderer ${state.pageReads.timeoutPhases.aboveRenderer} above-renderer ${state.pageReads.timeoutPhases.unknown} unknown, dispatch p50 ${describeDispatchCoverage(state.pageReads)}) ${state.pageReads.errors} errors ${state.pageReads.empty} empty ${state.pageReads.short} short`
    );
  }
  if (state.pageReads.dispatchUnmeasured > 0) {
    state.notes.push(
      `page_read_dispatch_unmeasured:${state.pageReads.dispatchUnmeasured}/${state.pageReads.ok}`
    );
  }
  if (content.violationCount > 0) {
    state.failReasons.push(`content_violations:${content.violationCount}`);
  }
  if (content.relationDropSessions.length > 0) {
    state.failReasons.push(
      `relation_drop:${content.relationDropSessions.length}`
    );
  }
  if (!invariants.readBackComplete) {
    state.failReasons.push(
      `read_back_incomplete:${content.readBackSessions}/${delivery.syncedSet.size}`
    );
  }
}

function resolveCrashRecovered(
  mode: Mode,
  dbHostRecovered: boolean | null,
  appRelaunched: boolean | null
): boolean | null {
  if (mode === "dbkill") {
    return dbHostRecovered;
  }
  if (mode === "appkill") {
    return appRelaunched;
  }
  return null;
}
