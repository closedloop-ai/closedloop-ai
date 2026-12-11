import {
  HISTORICAL_IMPORT_SESSION_TIMEOUT_MS,
  HISTORICAL_PARSE_TIMEOUT_MS,
  IMPORT_NO_MOVEMENT_GIVE_UP_MS,
} from "../../../shared/historical-import-bounds.js";
import {
  type Importer,
  isDurableImportProgress,
  isUnlandedImportOffer,
} from "../../dashboard/agent-dashboard-db-types.js";
import { captureInvocationDefinitionEvidence } from "../../packs/definition-content-collector.js";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import { delay } from "../../util/main-loop-scheduling.js";
import { type HarnessCollector, narrowHarness } from "../types.js";
import { BootImportLifecycle } from "./boot-import-watchdog.js";
import type { BoundedParseInvoker } from "./bounded-parse.js";
import {
  type CatchupCache,
  createCatchupCache,
  createPassSeenWriter,
} from "./catchup-cache.js";
import {
  abandonedPassEndsBootImport,
  CollectorImportScope,
  describeCollectorImportFailure,
  importOutcomeForAbandonedPass,
} from "./collector-import-failure-log.js";
import { BatchResumeCursors } from "./collector-manager-batch-resume.js";
import { ImportPauseGate } from "./collector-manager-import-pause.js";
import {
  composeIngestProgressReport,
  type IngestHarnessProgressReport,
  type IngestProgressReport,
  IngestProgressTracker,
} from "./collector-manager-ingest-progress.js";
import { applyLiveSessionSinks } from "./collector-manager-live-session-sinks.js";
import {
  createImportPauses,
  createLiveYieldGate,
  type ImportPauses,
} from "./collector-manager-low-duty-pacing.js";
import type { CollectorManagerOptions } from "./collector-manager-options.js";
import {
  loadExistingSessionIds,
  parseHistoricalSource,
} from "./collector-manager-pass-resources.js";
import { scanImportPass } from "./collector-manager-pass-scan.js";
import { createPassSessionLedger } from "./collector-manager-pass-session-ledger.js";
import { settleImportPassStores } from "./collector-manager-pass-settle.js";
import { importSessionForPass } from "./collector-manager-session-import.js";
import { teardownCollectorEpoch } from "./collector-manager-shutdown.js";
import { parseSourceForPass } from "./collector-manager-source-parse.js";
import {
  type DeferredImportTask,
  scheduleHarnessStartup,
} from "./collector-manager-startup.js";
import {
  createSourceBudgetSettler,
  LARGE_IMPORT_BACKLOG_THRESHOLD,
  sourcePathsForWatcherEventsWithOrigins,
  type WatcherEventSources,
} from "./collector-pending-sources.js";
import { defaultCollectors } from "./default-collectors.js";
import {
  createParseQuarantine,
  type ParseQuarantine,
  quarantinedCountsByStage,
  totalQuarantinedCount,
} from "./parse-quarantine.js";
import { isImportableCollectorSource } from "./source-admission.js";
import {
  type HarnessImportControls,
  HarnessImportOutcome,
  type HarnessImportResult,
  type HarnessWatcher,
  type HarnessWatcherEvent,
  harnessImportOutcomeFor,
} from "./watcher.js";

export class CollectorManager {
  private readonly options: CollectorManagerOptions;
  private readonly log: (message: string) => void;
  private readonly importer: Importer;
  private readonly collectors: HarnessCollector[];
  private readonly cooperativeDelay: (ms: number) => Promise<void>;
  private readonly pauses: ImportPauses;
  private readonly historicalImportSessionTimeoutMs: number | null;
  private readonly historicalParseTimeoutMs: number | null;
  private readonly parseQuarantineMaxAttempts: number | undefined;
  private readonly waitForRendererBackgroundSlot: () => Promise<void>;
  private readonly caches = new Map<string, CatchupCache>();
  private readonly quarantines = new Map<string, ParseQuarantine>();
  private readonly batchResume: BatchResumeCursors;
  private readonly watchers: HarnessWatcher[] = [];
  private readonly deferredImportTasks = new Set<DeferredImportTask>();
  private started = false;
  private stopped = false;
  private generation = 0;
  private readonly ingest: IngestProgressTracker;
  private readonly pause = new ImportPauseGate();
  private readonly bootImport: BootImportLifecycle;

  constructor(options: CollectorManagerOptions) {
    this.options = options;
    this.log = options.log ?? (() => {});
    this.ingest = new IngestProgressTracker(this.log);
    this.batchResume = new BatchResumeCursors({
      store: options.batchResumeCursorStore,
      log: this.log,
    });
    this.importer = options.importer;
    this.collectors =
      options.collectors ?? defaultCollectors(options, this.log);
    this.cooperativeDelay = options.cooperativeDelay ?? delay;
    this.pauses = createImportPauses({
      isStopped: () => this.stopped,
      delay: (ms) => this.cooperativeDelay(ms),
    });
    this.historicalImportSessionTimeoutMs =
      options.historicalImportSessionTimeoutMs === undefined
        ? HISTORICAL_IMPORT_SESSION_TIMEOUT_MS
        : options.historicalImportSessionTimeoutMs;
    this.historicalParseTimeoutMs =
      options.historicalParseTimeoutMs === undefined
        ? HISTORICAL_PARSE_TIMEOUT_MS
        : options.historicalParseTimeoutMs;
    this.parseQuarantineMaxAttempts = options.parseQuarantineMaxAttempts;
    this.waitForRendererBackgroundSlot =
      options.waitForRendererBackgroundSlot ?? (() => Promise.resolve());
    this.bootImport = new BootImportLifecycle({
      timeoutMs: options.bootImportWatchdogMs,
      isStopped: () => this.stopped,
      currentGeneration: () => this.generation,
      isPaused: () => this.pause.isPaused(),
      isAdvancing: () =>
        this.ingest.hasAdvancingPass(IMPORT_NO_MOVEMENT_GIVE_UP_MS),
      onComplete: () => this.options.onBootImportComplete?.(),
      onTimeout: () => this.options.onBootImportTimeout?.(),
      onRetriesExhausted: () => this.options.onBootImportRetriesExhausted?.(),
      log: this.log,
    });
    const ingestStores = options.ingestStores;
    for (const collector of this.collectors) {
      if (!collector.batch) {
        this.caches.set(
          collector.key,
          createCatchupCache({
            ...(ingestStores
              ? { store: ingestStores.catchupCache(collector.cacheName) }
              : {}),
            zeroSessionParseKey: () => collector.zeroSessionParseKey?.() ?? "",
          })
        );
      }
      this.quarantines.set(
        collector.key,
        createParseQuarantine({
          ...(ingestStores
            ? { store: ingestStores.parseQuarantine(collector.cacheName) }
            : {}),
          ...(this.parseQuarantineMaxAttempts === undefined
            ? {}
            : { maxAttempts: this.parseQuarantineMaxAttempts }),
        })
      );
    }
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.stopped = false;
    this.bootImport.reset();
    const gen = ++this.generation;
    const plan = scheduleHarnessStartup({
      collectors: this.collectors,
      isCollectorEnabled: this.options.isCollectorEnabled,
      getCollectionMode: this.options.getCollectionMode,
      historicalImportDelayMs: this.options.historicalImportDelayMs,
      historicalImportStaggerMs: this.options.historicalImportStaggerMs,
      catchupPollMs: this.options.catchupPollMs,
      watchDirectory: this.options.watchDirectory,
      onWatchLost: this.options.onWatchLost,
      runFullImport: (collector, viaWatcher, controls) =>
        this.runImportFor(collector, gen, viaWatcher, controls),
      runWatcherEventImport: (collector, events) =>
        this.runImportForWatcherEvents(collector, gen, events),
      log: this.log,
    });
    this.watchers.push(...plan.watchers);
    for (const task of plan.deferredTasks) {
      this.deferredImportTasks.add(task);
      void task.promise.finally(() => this.deferredImportTasks.delete(task));
    }
    if (plan.firstImportPromises.length === 0) {
      queueMicrotask(() => this.bootImport.settle(gen));
      return;
    }
    this.bootImport.arm(gen);
    void Promise.allSettled(plan.firstImportPromises).then(() => {
      this.bootImport.settle(gen);
    });
  }

  getIngestProgress(): IngestProgressReport {
    return composeIngestProgressReport({
      snapshot: this.ingest.snapshot(),
      importParked: this.pause.isParked(),
      bootComplete: this.bootImport.isComplete(),
      bootTimedOut: this.bootImport.isTimedOut(),
      bootRetriesExhausted: this.bootImport.isRetriesExhausted(),
      quarantinedCount: totalQuarantinedCount(this.quarantines.values()),
      quarantinedByStage: quarantinedCountsByStage(this.quarantines.values()),
    });
  }

  reportHarnessProgress(): IngestHarnessProgressReport[] {
    return this.ingest.reportHarnessProgress();
  }

  remainingPendingBytes(harnesses: readonly string[]): number | null {
    return this.ingest.remainingPendingBytes(harnesses);
  }

  getCollectors(): readonly HarnessCollector[] {
    return this.collectors;
  }

  pauseImport(): void {
    this.pause.pause();
  }

  resumeImport(): void {
    this.pause.resume();
  }

  isImportPaused(): boolean {
    return this.pause.isPaused();
  }

  stop(): Promise<void> {
    this.stopped = true;
    this.started = false;
    return teardownCollectorEpoch({
      clearBootImportWatchdog: () => this.bootImport.clear(),
      resumeImport: () => this.resumeImport(),
      ingest: this.ingest,
      batchResume: this.batchResume,
      deferredImportTasks: this.deferredImportTasks,
      watchers: this.watchers,
      caches: this.caches.values(),
      quarantines: this.quarantines.values(),
      historicalParseRunner: this.options.historicalParseRunner,
    });
  }

  private async runImportFor(
    collector: HarnessCollector,
    generation: number,
    viaWatcher: boolean,
    controls?: HarnessImportControls
  ): Promise<HarnessImportResult> {
    if (!this.isImportActive(generation)) {
      return { outcome: HarnessImportOutcome.Completed };
    }
    try {
      const result = await this.importHarness(
        collector,
        generation,
        viaWatcher,
        controls
      );
      if (result.imported > 0 && this.isImportActive(generation)) {
        this.options.emit();
      }
      return { outcome: harnessImportOutcomeFor(result.completed) };
    } catch (error) {
      const report = describeCollectorImportFailure(collector.key, error);
      this.log(report.line);
      const budgeted = this.ingest.abandonPass(collector.key, report.reason);
      const outcome = importOutcomeForAbandonedPass(report, budgeted);
      if (abandonedPassEndsBootImport(outcome, viaWatcher)) {
        this.bootImport.noteRetriesExhausted(generation);
      }
      return { outcome };
    }
  }

  private async runImportForWatcherEvents(
    collector: HarnessCollector,
    generation: number,
    events: HarnessWatcherEvent[]
  ): Promise<HarnessImportResult> {
    if (!this.isImportActive(generation)) {
      return { outcome: HarnessImportOutcome.Completed };
    }
    try {
      const result = await this.importSources({
        collector,
        generation,
        viaWatcher: true,
        resolveSources: () =>
          sourcePathsForWatcherEventsWithOrigins(collector, events),
        pruneCache: false,
        lowDutyImport: false,
      });
      if (result.imported > 0 && this.isImportActive(generation)) {
        this.options.emit();
      }
      return { outcome: HarnessImportOutcome.Completed };
    } catch (error) {
      this.log(
        describeCollectorImportFailure(
          collector.key,
          error,
          CollectorImportScope.Live
        ).line
      );
      return { outcome: HarnessImportOutcome.Incomplete };
    }
  }

  private importHarness(
    collector: HarnessCollector,
    generation: number,
    viaWatcher: boolean,
    controls?: HarnessImportControls
  ): Promise<ImportSourcesResult> {
    return this.importSources({
      collector,
      generation,
      viaWatcher,
      resolveSources: () => ({
        sources: collector
          .listSources()
          .filter((source) => isImportableCollectorSource(collector, source)),
        changedPathsBySource: new Map(),
      }),
      pruneCache: true,
      parseSource: parseHistoricalSource(
        collector,
        this.options.historicalParseRunner,
        this.options.onIngestFailure,
        () => this.isImportActive(generation)
      ),
      lowDutyImport: true,
      shouldYieldToLiveEvents: controls?.shouldYieldToLiveEvents,
    });
  }

  private async importSources({
    collector,
    generation,
    viaWatcher,
    resolveSources,
    pruneCache,
    lowDutyImport,
    shouldYieldToLiveEvents,
    parseSource = parseHistoricalSource(
      collector,
      undefined,
      this.options.onIngestFailure,
      () => this.isImportActive(generation)
    ),
  }: {
    collector: HarnessCollector;
    generation: number;
    viaWatcher: boolean;
    resolveSources: () => WatcherEventSources;
    pruneCache: boolean;
    lowDutyImport: boolean;
    shouldYieldToLiveEvents?: () => boolean;
    parseSource?: BoundedParseInvoker;
  }): Promise<ImportSourcesResult> {
    const cache = this.caches.get(collector.key);
    const quarantine = lowDutyImport
      ? this.quarantines.get(collector.key)
      : undefined;
    const { fileCollector, batchCollector } = narrowHarness(collector);
    const scan = await scanImportPass({
      collector,
      cache,
      quarantine,
      generation,
      lowDutyImport,
      ingest: this.ingest,
      resolveSources,
      loadExistingSessionIds: () =>
        loadExistingSessionIds({
          collector,
          cache,
          lowDutyImport,
          listExistingSessionIds: this.options.listExistingSessionIds,
          log: this.log,
        }),
      waitForRendererBackgroundSlot: this.waitForRendererBackgroundSlot,
      isImportActive: (gen) => this.isImportActive(gen),
      deleteSessionRow: this.options.deleteSessionRow,
      log: this.log,
      e2eAbandonHistoricalPass: this.options.e2eAbandonHistoricalPass,
      accountHold: this.options.accountHold,
      listExistingSessionIds: this.options.listExistingSessionIds,
    });
    if (!scan.active) {
      return { imported: 0, completed: false };
    }
    const {
      sources,
      changedPathsBySource,
      pendingSources,
      pendingBytesBySource,
      existingSessionIds,
      trackProgress,
      takeUnheld,
    } = scan;

    const throttleImports =
      pendingSources.length > LARGE_IMPORT_BACKLOG_THRESHOLD;
    let imported = 0;
    const seenWriter = cache ? createPassSeenWriter(cache) : undefined;
    let parseMsTotal = 0;
    let importMsTotal = 0;
    const liveYield = createLiveYieldGate(
      lowDutyImport,
      shouldYieldToLiveEvents
    );
    const useResumeCursor = lowDutyImport && batchCollector !== undefined;
    const completeSource = async (
      source: string,
      durable: boolean
    ): Promise<void> => {
      liveYield.noteSourceCompleted();
      if (useResumeCursor && durable && this.isImportActive(generation)) {
        await this.batchResume.forget(collector.key, source);
      }
      if (trackProgress) {
        this.ingest.advance(
          collector.key,
          parseMsTotal,
          importMsTotal,
          durable,
          pendingBytesBySource.get(source) ?? 0
        );
      }
    };
    const ledger = createPassSessionLedger(collector, existingSessionIds);
    const yieldToLiveEvents = async (): Promise<ImportSourcesResult> => {
      this.ingest.noteSuspended(collector.key);
      await this.batchResume.flush();
      return { imported, completed: false };
    };

    for (const pendingSource of pendingSources) {
      if (!this.isImportActive(generation)) {
        break;
      }
      if (lowDutyImport && this.pause.isPaused()) {
        this.ingest.noteSuspended(collector.key);
        liveYield.noteParked();
        await this.pause.wait();
        liveYield.noteUnparked();
        this.ingest.noteResumed(collector.key);
        if (!this.isImportActive(generation)) {
          break;
        }
      }
      const sourceStartedAt = Date.now();
      const { source, stat, extraMtime, snapshot } = pendingSource;
      let sourceImported = true;
      const parsePolicy = effectiveParsePolicy();

      const parsed = await parseSourceForPass({
        parseSource: (path, onDispatch) =>
          parseSource(path, onDispatch, parsePolicy),
        collector,
        source,
        stat,
        extraMtime,
        cache,
        quarantine,
        lowDutyImport,
        parseTimeoutMs: this.historicalParseTimeoutMs,
        isImportActive: () => this.isImportActive(generation),
        abortInFlightParse: () =>
          this.options.historicalParseRunner?.abortInFlightParse?.(),
        onIngestFailure: this.options.onIngestFailure,
        log: this.log,
      });
      parseMsTotal += parsed.parseMs;
      const outcome = parsed.outcome;
      if (outcome.kind === "superseded" || !this.isImportActive(generation)) {
        sourceImported = false;
        break;
      }
      if (outcome.kind === "timedOut" || outcome.kind === "threw") {
        const durable =
          outcome.kind === "timedOut"
            ? outcome.quarantined
            : outcome.markedSeen && ledger.isSourceDurable(source);
        await completeSource(source, durable);
        if (throttleImports) {
          await this.pauses.afterLargeBacklogSource(sourceStartedAt);
        }
        if (liveYield.shouldYield()) {
          return await yieldToLiveEvents();
        }
        continue;
      }
      const taken = await takeUnheld(pendingSource, outcome.sessions);
      const { sessions, anyHeld } = taken;
      if (
        !anyHeld &&
        sessions.length === 0 &&
        fileCollector?.isBurstArtifactSource?.(source) &&
        fileCollector.sessionIdForSource &&
        this.options.deleteSessionRow
      ) {
        const sessionId = fileCollector.sessionIdForSource(source);
        if (sessionId) {
          await this.options.deleteSessionRow(sessionId);
        }
      }

      const budget = createSourceBudgetSettler({
        batchSource: collector.batch === true,
        harness: collector.key,
        isActive: () => this.isImportActive(generation),
        log: this.log,
        quarantine,
        source,
        stat,
      });
      try {
        for (const [index, session] of sessions.entries()) {
          if (!this.isImportActive(generation)) {
            sourceImported = false;
            break;
          }
          if (
            useResumeCursor &&
            (await this.batchResume.isImported(
              collector.key,
              source,
              session.sessionId,
              snapshot?.fingerprint ?? null
            )) &&
            ledger.sinkStillHolds(session.sessionId)
          ) {
            continue;
          }
          const sessionImportStartedAt = Date.now();
          if (viaWatcher && generation === this.generation) {
            this.options.onWatcherEmission?.(collector.key, session.sessionId);
          }
          if (lowDutyImport) {
            await this.cooperativeDelay(0);
          }
          await applyLiveSessionSinks({
            session,
            harness: collector.key,
            source,
            viaWatcher,
            lowDutyImport,
            generationIsCurrent: generation === this.generation,
            changedPaths: changedPathsBySource.get(source),
            onLiveTranscriptActivity: this.options.onLiveTranscriptActivity,
            captureDefinitionEvidence:
              this.options.captureInvocationDefinitionEvidence ??
              captureInvocationDefinitionEvidence,
            log: this.log,
          });
          if (!this.isImportActive(generation)) {
            sourceImported = false;
            break;
          }
          const importStartedAt = Date.now();
          let starvedBehindAnotherWrite = false;
          const result = await importSessionForPass({
            importer: this.importer,
            log: this.log,
            session,
            harness: collector.key,
            source,
            boundMs: lowDutyImport
              ? this.historicalImportSessionTimeoutMs
              : null,
            onTimedOut: budget.noteImportTimedOut,
            onStarvedBehindAnotherWrite: () => {
              starvedBehindAnotherWrite = true;
            },
            parsePolicy,
            onSessionSealed: this.options.onSessionSealed,
          });
          importMsTotal += Date.now() - importStartedAt;
          if (!this.isImportActive(generation)) {
            sourceImported = false;
            break;
          }
          if (result.failed) {
            sourceImported = false;
            this.log(
              `session import failed [${collector.key}]: ${session.sessionId} skipped this pass (source left unmarked for retry)`
            );
          }
          if (result.incomplete) {
            sourceImported = false;
          }
          if (!starvedBehindAnotherWrite && isUnlandedImportOffer(result)) {
            budget.noteImportDidNotLand();
          }
          if (isDurableImportProgress(result)) {
            imported++;
            liveYield.noteSessionImported();
            ledger.noteImported(session.sessionId);
            if (useResumeCursor && !result.incomplete) {
              await this.batchResume.noteImported(
                collector.key,
                source,
                session.sessionId,
                snapshot?.fingerprint ?? null
              );
            }
          }
          if (lowDutyImport && index < sessions.length - 1) {
            await this.pauses.afterHistoricalSession(sessionImportStartedAt);
            if (!this.isImportActive(generation)) {
              sourceImported = false;
              break;
            }
            const cursorCanRecordProgress = !(
              useResumeCursor &&
              (await this.batchResume.isSaturated(collector.key, source))
            );
            if (cursorCanRecordProgress && liveYield.shouldYieldMidSource()) {
              return await yieldToLiveEvents();
            }
          }
        }
      } finally {
        budget.settle();
      }
      sourceImported = taken.settleHold(
        sourceImported && this.isImportActive(generation)
      );

      const yieldedNoSession = sessions.length === 0;
      if (
        sourceImported &&
        this.isImportActive(generation) &&
        !collector.batch
      ) {
        seenWriter?.markSeen(source, stat, extraMtime, { yieldedNoSession });
      }
      const finished = sourceImported && this.isImportActive(generation);
      const committed =
        finished &&
        batchCollector?.markSourceImported?.(source, snapshot) !== false;
      await completeSource(
        source,
        budget.settle() ||
          (committed && ledger.isSourceDurable(source, yieldedNoSession))
      );
      if (throttleImports) {
        await this.pauses.afterLargeBacklogSource(sourceStartedAt);
      }
      if (liveYield.shouldYield()) {
        return await yieldToLiveEvents();
      }
    }

    if (trackProgress && this.isImportActive(generation)) {
      this.ingest.settlePass(collector.key);
    }

    settleImportPassStores({
      cache,
      collector,
      isActive: this.isImportActive(generation),
      pruneCache,
      quarantine,
      sources,
    });
    return { imported, completed: true };
  }

  private isImportActive(generation: number): boolean {
    return !(this.stopped || generation !== this.generation);
  }
}

type ImportSourcesResult = {
  imported: number;
  completed: boolean;
};
