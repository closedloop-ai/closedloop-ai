/**
 * @file data-revision-rebuild.ts
 * @description FEA-1785 boot-time data-revision rebuild. After the initial
 * import pass settles, re-derives every session whose `data_revision` differs
 * from the current `DATA_REVISION` and whose source transcript still exists:
 * per-session transactional delete + re-parse + re-insert via the normal
 * import path. Sessions whose source is gone keep their existing derived rows;
 * their `session_analytics` rollup IS recomputed from stored metadata
 * (FEA-2641). Revision 38 can then conservatively rebuild invocation-derived
 * rows from deterministic stored data and stamp only on success; older rebuild
 * policies leave the revision stale as the durable retry marker. A LIVE capture
 * is skipped: ordinary reimport re-derives and stamps it, except a revision-0
 * row with no new activity, which the owed live-capture recheck reruns this
 * rebuild for (ISS-14772). A non-terminal session silent past the staleness
 * bound is admitted (ISS-8601): no reimport is coming for it. A surviving
 * source whose parse yields no session under current semantics (e.g. the codex
 * re-serialization burst signature) is an import artifact and its local
 * session row is deleted outright.
 */

import type { AnalyticsRollupRecomputeResult } from "../../database/analytics-recompute.js";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import {
  type Harness,
  type HarnessCollector,
  type NormalizedSession,
  narrowHarness,
} from "../types.js";
import {
  COMPONENT_INVOCATION_STORED_REBUILD_REVISION,
  dataRevisionFor,
} from "./data-revision.js";
import { pruneFoldedChildRows } from "./data-revision-folded-child-prune.js";
import {
  createRebuildOutstanding,
  markRetryable,
  outstandingRemaining,
  type RebuildOutstanding,
} from "./data-revision-rebuild-outstanding.js";
import {
  type DataRevisionParseSource,
  DataRevisionSourceParseResultKind,
  handleMappedSourceParseFailure,
  handleUnmappedSourceParseFailure,
  parseDataRevisionSource,
} from "./data-revision-rebuild-parse.js";
import {
  createDataRevisionRebuildProgressReporter,
  type DataRevisionRebuildProgress,
} from "./data-revision-rebuild-progress.js";
import { promoteSessionProjection } from "./data-revision-rebuild-projection-gate.js";
import {
  groupTerminalStaleByHarness,
  type StaleRevisionSessionRow,
  wedgedAdmittedIds,
} from "./data-revision-rebuild-stale-selection.js";
import { rebuildStoredComponentInvocations } from "./data-revision-rebuild-stored-invocations.js";
import {
  createEmptyDataRevisionRebuildSummary,
  type DataRevisionRebuildSummary,
  logRebuildSummary,
} from "./data-revision-rebuild-summary.js";
import { isImportableCollectorSource } from "./source-admission.js";

export const DATA_REVISION_REBUILD_WRITE_PAUSE_MS = 50;
export const DATA_REVISION_REBUILD_IDLE_PAUSE_MS = 0;

export type DataRevisionRebuildDatabase = {
  listStaleRevisionSessions(
    currentRevision: number
  ): Promise<StaleRevisionSessionRow[]>;
  now?: () => string | Promise<string>;
  rebuildSessionFromParse(
    session: NormalizedSession,
    harness: Harness,
    projectionRevision?: string | null,
    parsePolicy?: ParsePolicy
  ): Promise<{
    rebuilt: boolean;
    activeRace: boolean;
    storageReset?: boolean;
    needsResync?: boolean;
  }>;
  rebuildComponentInvocationsFromStoredRows?(
    sessionId: string,
    currentRevision: number,
    parsePolicy?: ParsePolicy
  ): Promise<{
    rebuilt: boolean;
    activeRace: boolean;
    storageReset?: boolean;
    needsResync?: boolean;
  }>;
  deleteSessionRow(sessionId: string): Promise<boolean>;
  claimProjectionCandidate?(sessionId: string, revision: string): Promise<void>;
  releaseProjectionCandidate?(sessionId: string): Promise<void>;
  recomputeAnalyticsRollups?(
    sessionIds: string[]
  ): Promise<AnalyticsRollupRecomputeResult>;
};

export type DataRevisionRebuildOptions = {
  collectors: readonly HarnessCollector[];
  db: DataRevisionRebuildDatabase;
  parsePolicy?: ParsePolicy;
  log?: (message: string) => void;
  parseSource?: DataRevisionParseSource;
  cooperativeDelay?: (ms: number) => Promise<void>;
  isDbHostUnderMemoryPressure?: () => boolean;
  hasRecentRendererRead?: () => boolean;
  shouldContinue?: () => boolean;
  useStoredComponentInvocationRebuild?: boolean;
  reportSummary?: (summary: DataRevisionRebuildSummary) => void;
  reportProgress?: (progress: DataRevisionRebuildProgress) => void;
};

export async function runDataRevisionRebuild(
  options: DataRevisionRebuildOptions
): Promise<DataRevisionRebuildSummary> {
  const summary = createEmptyDataRevisionRebuildSummary();
  try {
    return await runDataRevisionRebuildInto(options, summary);
  } finally {
    options.reportSummary?.(summary);
  }
}

async function runDataRevisionRebuildInto(
  options: DataRevisionRebuildOptions,
  summary: DataRevisionRebuildSummary
): Promise<DataRevisionRebuildSummary> {
  const log = options.log ?? (() => {});
  const shouldContinue = options.shouldContinue ?? (() => true);

  const parsePolicy = options.parsePolicy ?? effectiveParsePolicy();
  const stale = await options.db.listStaleRevisionSessions(
    dataRevisionFor(parsePolicy)
  );
  summary.staleTotal = stale.length;
  if (stale.length === 0 || !shouldContinue()) {
    return summary;
  }

  const now = resolveRebuildClock(await options.db.now?.());

  const pass = createRebuildPass(
    options,
    summary,
    stale,
    log,
    shouldContinue,
    now,
    parsePolicy
  );
  pass.reportProgress();
  await drainCollectorSources(pass);
  absorbUncollectedHarnesses(pass);
  await runRepairTail(pass);

  logRebuildSummary(summary, log, dataRevisionFor(parsePolicy));
  return summary;
}

async function recomputeMissingSourceRollups(
  db: DataRevisionRebuildDatabase,
  missingSourceIds: string[],
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void
): Promise<string[]> {
  if (missingSourceIds.length === 0) {
    return [];
  }
  if (!db.recomputeAnalyticsRollups) {
    log(
      `data-revision rebuild: no rollup-recompute bridge for ${missingSourceIds.length} session(s); withholding the stamp so they stay retryable`
    );
    return [];
  }
  try {
    const result = await db.recomputeAnalyticsRollups(missingSourceIds);
    summary.missingSourceRollupsRecomputed = result.committed;
    if (result.failed > 0) {
      const failedIds = result.failedSessionIds;
      const withheld = resolveNamedFailures(
        failedIds,
        result.failed,
        missingSourceIds
      );
      const readyIds = withheld
        ? missingSourceIds.filter((id) => !withheld.has(id))
        : [];
      const outcome = describeStampWithholding(
        withheld,
        failedIds,
        missingSourceIds.length,
        readyIds.length
      );
      log(
        `data-revision rebuild: missing-source rollup recompute failed for ${result.failed}/${result.attempted} session(s); ${result.committed} committed, ${outcome}`
      );
      return readyIds;
    }
    return missingSourceIds;
  } catch (error) {
    log(
      `data-revision rebuild: missing-source rollup recompute failed: ${error instanceof Error ? error.message : String(error)}`
    );
    return [];
  }
}

async function rebuildHarness(
  collector: HarnessCollector,
  pending: Set<string>,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  parseSource: DataRevisionParseSource,
  pauseAfterWrite: () => Promise<void>,
  shouldContinue: () => boolean,
  outstanding: RebuildOutstanding,
  reportProgress: () => void,
  parsePolicy: ParsePolicy
): Promise<void> {
  const { fileCollector, batchCollector } = narrowHarness(collector);
  const sources =
    batchCollector?.listSourcesForRebuild?.() ?? collector.listSources();
  const unmappedParserErrorPending = new Set<string>();
  const unmappedSourcePresentRetryPending = new Set<string>();
  for (const source of sources) {
    if (pending.size === 0) {
      return;
    }
    if (!shouldContinue()) {
      countUnmappedParserErrors(
        pending,
        summary,
        unmappedParserErrorPending,
        outstanding
      );
      return;
    }
    if (!isImportableCollectorSource(collector, source)) {
      continue;
    }
    const sid = fileCollector?.sessionIdForSource?.(source) ?? null;
    if (sid === null) {
      await rebuildUnmappedSource(
        collector,
        source,
        pending,
        db,
        summary,
        log,
        parseSource,
        pauseAfterWrite,
        shouldContinue,
        unmappedParserErrorPending,
        unmappedSourcePresentRetryPending,
        outstanding,
        reportProgress,
        parsePolicy
      );
      reportProgress();
      continue;
    }
    if (!pending.has(sid)) {
      continue;
    }
    await rebuildMappedSource(
      collector,
      source,
      sid,
      pending,
      db,
      summary,
      log,
      parseSource,
      pauseAfterWrite,
      shouldContinue,
      outstanding,
      parsePolicy
    );
    if (summary.storageReset) {
      return;
    }
    reportProgress();
  }
  for (const sid of unmappedSourcePresentRetryPending) {
    pending.delete(sid);
    unmappedParserErrorPending.delete(sid);
    markRetryable(outstanding, sid);
  }
  countUnmappedParserErrors(
    pending,
    summary,
    unmappedParserErrorPending,
    outstanding
  );
  reportProgress();
}

function countUnmappedParserErrors(
  pending: Set<string>,
  summary: DataRevisionRebuildSummary,
  unmappedParserErrorPending: Set<string>,
  outstanding: RebuildOutstanding
): void {
  for (const sid of unmappedParserErrorPending) {
    if (pending.delete(sid)) {
      summary.parseErrors++;
      outstanding.parserOutputFallbackIds.add(sid);
    }
  }
}

async function rebuildMappedSource(
  collector: HarnessCollector,
  source: string,
  sid: string,
  pending: Set<string>,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  parseSource: DataRevisionParseSource,
  pauseAfterWrite: () => Promise<void>,
  shouldContinue: () => boolean,
  outstanding: RebuildOutstanding,
  parsePolicy: ParsePolicy
): Promise<void> {
  if (!shouldContinue()) {
    return;
  }
  const parsed = await parseDataRevisionSource(
    collector,
    source,
    parseSource,
    log
  );
  if (parsed.kind !== DataRevisionSourceParseResultKind.Sessions) {
    handleMappedSourceParseFailure(
      collector.key,
      sid,
      parsed,
      pending,
      summary,
      outstanding,
      log
    );
    return;
  }
  const { sessions } = parsed;
  const match = sessions.find((s) => s.sessionId === sid);
  if (match) {
    if (!shouldContinue()) {
      return;
    }
    await applyRebuild(
      collector.key,
      match,
      pending,
      db,
      summary,
      outstanding,
      log,
      parsePolicy
    );
    if (summary.storageReset) {
      return;
    }
    await pauseAfterWrite();
    return;
  }
  if (sessions.length === 0) {
    await handleEmptyMappedSource(
      collector,
      source,
      sid,
      pending,
      db,
      summary,
      log,
      pauseAfterWrite,
      shouldContinue,
      outstanding
    );
  } else {
    summary.unmatchedSource++;
    pending.delete(sid);
    markRetryable(outstanding, sid);
  }
}

async function rebuildUnmappedSource(
  collector: HarnessCollector,
  source: string,
  pending: Set<string>,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  parseSource: DataRevisionParseSource,
  pauseAfterWrite: () => Promise<void>,
  shouldContinue: () => boolean,
  unmappedParserErrorPending: Set<string>,
  unmappedSourcePresentRetryPending: Set<string>,
  outstanding: RebuildOutstanding,
  reportProgress: () => void,
  parsePolicy: ParsePolicy
): Promise<void> {
  if (!shouldContinue()) {
    return;
  }
  const parsed = await parseDataRevisionSource(
    collector,
    source,
    parseSource,
    log
  );
  if (parsed.kind !== DataRevisionSourceParseResultKind.Sessions) {
    handleUnmappedSourceParseFailure(
      collector.key,
      parsed,
      pending,
      unmappedParserErrorPending,
      unmappedSourcePresentRetryPending,
      log,
      summary
    );
    return;
  }
  const { sessions } = parsed;
  if (sessions.length === 0) {
    for (const sid of pending) {
      unmappedSourcePresentRetryPending.add(sid);
    }
    return;
  }
  const pruned = await pruneFoldedChildRows({
    harness: collector.key,
    sessions,
    pending,
    deleteSessionRow: (sessionId) => db.deleteSessionRow(sessionId),
    log,
    pauseAfterWrite,
    shouldContinue,
  });
  summary.deleted += pruned.deletedIds.length;
  summary.errors += pruned.errors;
  for (const refusedId of pruned.refusedIds) {
    pending.delete(refusedId);
    markRetryable(outstanding, refusedId);
  }
  for (const session of sessions) {
    if (pending.size === 0 || !shouldContinue()) {
      return;
    }
    if (pending.has(session.sessionId)) {
      await applyRebuild(
        collector.key,
        session,
        pending,
        db,
        summary,
        outstanding,
        log,
        parsePolicy
      );
      if (summary.storageReset) {
        return;
      }
      reportProgress();
      await pauseAfterWrite();
    }
  }
}

async function applyRebuild(
  harness: Harness,
  session: NormalizedSession,
  pending: Set<string>,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  outstanding: RebuildOutstanding,
  log: (message: string) => void,
  parsePolicy: ParsePolicy
): Promise<void> {
  const { result } = await promoteSessionProjection(
    harness,
    session,
    db,
    log,
    parsePolicy
  );
  if (result.storageReset) {
    summary.storageReset = true;
    return;
  }
  if (result.rebuilt) {
    summary.rebuilt++;
    if (result.needsResync) {
      summary.changedSessionIds.push(session.sessionId);
    }
  } else if (result.activeRace) {
    summary.raceSkipped++;
  } else {
    summary.errors++;
    markRetryable(outstanding, session.sessionId);
  }
  pending.delete(session.sessionId);
}

async function handleEmptyMappedSource(
  collector: HarnessCollector,
  source: string,
  sessionId: string,
  pending: Set<string>,
  db: DataRevisionRebuildDatabase,
  summary: DataRevisionRebuildSummary,
  log: (message: string) => void,
  pauseAfterWrite: () => Promise<void>,
  shouldContinue: () => boolean,
  outstanding: RebuildOutstanding
): Promise<void> {
  const isBurstArtifact =
    !collector.batch && collector.isBurstArtifactSource?.(source) === true;
  if (!isBurstArtifact) {
    pending.delete(sessionId);
    markRetryable(outstanding, sessionId);
    return;
  }
  if (!shouldContinue()) {
    return;
  }
  const deleted = await db.deleteSessionRow(sessionId);
  pending.delete(sessionId);
  if (!deleted) {
    markRetryable(outstanding, sessionId);
    return;
  }
  summary.deleted++;
  await pauseAfterWrite();
  log(
    `data-revision rebuild [${collector.key}]: deleted import artifact ${sessionId} (current parser skips its source)`
  );
}

function resolveWritePauseMs(
  underPressure: boolean,
  recentRendererRead: boolean
): number {
  return underPressure || recentRendererRead
    ? DATA_REVISION_REBUILD_WRITE_PAUSE_MS
    : DATA_REVISION_REBUILD_IDLE_PAUSE_MS;
}

function buildAdaptivePauseAfterWrite(
  options: DataRevisionRebuildOptions
): () => Promise<void> {
  const isUnderPressure = options.isDbHostUnderMemoryPressure ?? (() => false);
  const hasRecentRead = options.hasRecentRendererRead ?? (() => false);
  return () =>
    options.cooperativeDelay?.(
      resolveWritePauseMs(isUnderPressure(), hasRecentRead())
    ) ?? Promise.resolve();
}

function resolveNamedFailures(
  failedSessionIds: readonly string[] | undefined,
  failed: number,
  cohort: readonly string[]
): Set<string> | null {
  if (failedSessionIds === undefined) {
    return null;
  }
  const named = new Set(failedSessionIds);
  if (named.size !== failedSessionIds.length || named.size !== failed) {
    return null;
  }
  const inCohort = new Set(cohort);
  for (const id of named) {
    if (!inCohort.has(id)) {
      return null;
    }
  }
  return named;
}

function describeStampWithholding(
  withheld: Set<string> | null,
  named: readonly string[] | undefined,
  cohortSize: number,
  readyCount: number
): string {
  if (withheld) {
    return `withholding the stamp for the ${cohortSize - readyCount} session(s) it named`;
  }
  if (named === undefined) {
    return `withholding the stamp for all ${cohortSize} session(s) (the bridge did not name the unrepaired subset)`;
  }
  return `withholding the stamp for all ${cohortSize} session(s) (the bridge named ${named.length} session(s) that are not a unique subset of the cohort matching its own failure count)`;
}

type DataRevisionRebuildPass = {
  options: DataRevisionRebuildOptions;
  parsePolicy: ParsePolicy;
  summary: DataRevisionRebuildSummary;
  log: (message: string) => void;
  parseSource: DataRevisionParseSource;
  pauseAfterWrite: () => Promise<void>;
  shouldContinue: () => boolean;
  pendingByHarness: Map<string, Set<string>>;
  wedgedAdmitted: Set<string>;
  outstanding: RebuildOutstanding;
  missingSourceIds: string[];
  repairTailComplete: boolean;
  reportProgress: () => void;
};

function createRebuildPass(
  options: DataRevisionRebuildOptions,
  summary: DataRevisionRebuildSummary,
  stale: readonly StaleRevisionSessionRow[],
  log: (message: string) => void,
  shouldContinue: () => boolean,
  now: Date,
  parsePolicy: ParsePolicy
): DataRevisionRebuildPass {
  const parseSource =
    options.parseSource ?? ((collector, source) => collector.parse(source));
  const pass: DataRevisionRebuildPass = {
    options,
    parsePolicy,
    summary,
    log,
    parseSource: (collector, source) =>
      parseSource(collector, source, parsePolicy),
    pauseAfterWrite: buildAdaptivePauseAfterWrite(options),
    shouldContinue,
    pendingByHarness: groupTerminalStaleByHarness(stale, summary, now),
    wedgedAdmitted: wedgedAdmittedIds(stale, now),
    outstanding: createRebuildOutstanding(),
    missingSourceIds: [],
    repairTailComplete: false,
    reportProgress: () => {},
  };
  pass.reportProgress = createDataRevisionRebuildProgressReporter(
    pass.pendingByHarness,
    options.reportProgress,
    () => outstandingRemaining(pass.outstanding, pass.repairTailComplete)
  );
  return pass;
}

async function drainCollectorSources(
  pass: DataRevisionRebuildPass
): Promise<void> {
  for (const collector of pass.options.collectors) {
    const pending = pass.pendingByHarness.get(collector.key);
    if (!pending?.size) {
      continue;
    }
    await rebuildHarness(
      collector,
      pending,
      pass.options.db,
      pass.summary,
      pass.log,
      pass.parseSource,
      pass.pauseAfterWrite,
      pass.shouldContinue,
      pass.outstanding,
      pass.reportProgress,
      pass.parsePolicy
    );
    if (pass.summary.storageReset) {
      return;
    }
    pass.log(
      `data-revision rebuild [${collector.key}]: missingSource=${pending.size}`
    );
    deferToRepairTail(pass, collector.key, pending);
    pass.reportProgress();
  }
}

function absorbUncollectedHarnesses(pass: DataRevisionRebuildPass): void {
  if (pass.summary.storageReset) {
    return;
  }
  for (const [key, orphaned] of pass.pendingByHarness) {
    deferToRepairTail(pass, key, orphaned);
  }
  pass.reportProgress();
}

function deferToRepairTail(
  pass: DataRevisionRebuildPass,
  harnessKey: string,
  unresolved: Set<string>
): void {
  pass.summary.missingSource += unresolved.size;
  pass.missingSourceIds.push(...unresolved);
  for (const sessionId of unresolved) {
    pass.outstanding.repairPendingIds.add(sessionId);
  }
  pass.pendingByHarness.delete(harnessKey);
}

async function runRepairTail(pass: DataRevisionRebuildPass): Promise<void> {
  const repairableIds = [
    ...new Set([
      ...pass.missingSourceIds,
      ...pass.outstanding.parserOutputFallbackIds,
    ]),
  ];
  let stampReadyIds: string[] = repairableIds;
  if (!pass.summary.storageReset && pass.shouldContinue()) {
    stampReadyIds = await recomputeMissingSourceRollups(
      pass.options.db,
      repairableIds,
      pass.summary,
      pass.log
    );
  }
  stampReadyIds = stampReadyIds.filter((id) => !pass.wedgedAdmitted.has(id));
  const stampReady = new Set(stampReadyIds);
  for (const sessionId of repairableIds) {
    if (!stampReady.has(sessionId)) {
      markRetryable(pass.outstanding, sessionId);
    }
  }

  if (
    isStoredComponentInvocationBridgeEnabled(
      pass.options,
      dataRevisionFor(pass.parsePolicy)
    ) &&
    !pass.summary.storageReset &&
    pass.shouldContinue()
  ) {
    await rebuildStoredComponentInvocations(
      stampReadyIds,
      pass.parsePolicy,
      pass.options.db,
      pass.summary,
      pass.log,
      pass.pauseAfterWrite,
      pass.shouldContinue
    );
  }

  if (!pass.summary.storageReset && pass.shouldContinue()) {
    pass.repairTailComplete = true;
    pass.reportProgress();
  }
}

function isStoredComponentInvocationBridgeEnabled(
  options: DataRevisionRebuildOptions,
  currentRevision: number
): boolean {
  return (
    currentRevision >= COMPONENT_INVOCATION_STORED_REBUILD_REVISION &&
    options.useStoredComponentInvocationRebuild === true
  );
}

export function resolveRebuildClock(reading: string | undefined): Date {
  const parsed = reading === undefined ? null : new Date(reading);
  return parsed && Number.isFinite(parsed.getTime()) ? parsed : new Date();
}
