import { randomUUID } from "node:crypto";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { DesktopAgentSessionsAck } from "../cloud/cloud-protocol.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { DesktopSyncBatchOutcome } from "../telemetry/app-otel-runtime.js";
import { reportFreshestSessionLagAnomaly } from "../telemetry/sync-freshness-lag-telemetry.js";
import { adoptStrandedOutboxRows } from "./adopt-stranded-outbox-rows.js";
import type { SessionAttributionResolverCache } from "./agent-session-attribution.js";
import { classifyDeadLetteredSession } from "./agent-session-dead-letter-sync-state.js";
import {
  advanceIncrementalPassCount,
  selectDrainCandidates,
} from "./agent-session-drain-selection.js";
import { resolveFreshestUpdatedAtMs } from "./agent-session-freshness-lag.js";
import { resolveEmptyHydration } from "./agent-session-hydration-absence.js";
import { hydrateSyncCandidates } from "./agent-session-hydration-budget.js";
import { runIncrementalUpdatePass } from "./agent-session-incremental-update-pass.js";
import { createOutboxWriters } from "./agent-session-outbox-writers.js";
import { collectOwedIds, dequeueOwedIds } from "./agent-session-owed-queues.js";
import {
  handlePreparationFailures,
  inProcessAgentSessionPayloadPreparer,
  prepareCandidatePayloadsIsolated,
  selectHydratableCandidateIds,
} from "./agent-session-payload-preparation.js";
import { SessionProgressTally } from "./agent-session-progress-tally.js";
import { sessionLaneMayRun } from "./agent-session-run-gate.js";
import { SentinelDeferralRelease } from "./agent-session-seal-release.js";
import {
  acceptedAckInput,
  processAcceptedAck,
  type SentBatchAttempt,
} from "./agent-session-sync-accepted-ack.js";
import { createSessionAttemptReporter } from "./agent-session-sync-attempt-reporter.js";
import {
  MAX_CONSECUTIVE_TRANSPORT_ERRORS,
  SESSION_PAYLOAD_BYTE_CAP,
  SESSION_PAYLOAD_CONTENT_BYTE_CAP,
  UNCONFIRMED_ABSENCE_BACKOFF_MS,
} from "./agent-session-sync-backoff-policy.js";
import {
  isEvidencePagingDeferral,
  resolvePreSendDeferral,
  SessionSyncCapability,
} from "./agent-session-sync-capabilities.js";
import { AgentComponentSyncLane } from "./agent-session-sync-component-lane.js";
import { syncPayloadSizerFor } from "./agent-session-sync-compression.js";
import {
  type AgentSessionSyncBatch,
  AgentSessionSyncClass,
  buildAgentSessionSyncBatch,
  type SyncedAgentSession,
} from "./agent-session-sync-contract.js";
import { createSessionCursorPersister } from "./agent-session-sync-cursor-persist.js";
import type { SessionCursorBoundary } from "./agent-session-sync-cursor-prefix.js";
import {
  type DeadLetterLifecycleDeps,
  enforceDeadLetterCap,
  markDeadLettered,
  promoteDeadLetterIfIdle,
  recoverExpiredDeadLetters,
  resetDeadLetterRevisitAfterDrainedAck,
} from "./agent-session-sync-dead-letter-lifecycle.js";
import {
  applyPendingChunkDiscard,
  deadLetterOversizedLocalSession,
  reconcilePendingOutboxIfIdle,
  type SessionDispositionDeps,
  screenUploadableCandidates,
} from "./agent-session-sync-dispositions.js";
import { createSessionFoldRunners } from "./agent-session-sync-fold-runners.js";
import {
  createSyncPassIdentityGuard,
  type SyncPassIdentityGuard,
} from "./agent-session-sync-pass-identity.js";
import {
  SyncPassPump,
  type SyncPassRun,
} from "./agent-session-sync-pass-pump.js";
import {
  SyncPassOutcome,
  SyncPassTrigger,
} from "./agent-session-sync-pass-trace.js";
import {
  type AgentSessionPayloadPreparer,
  tilingStrippedSessionIds,
  type UnsendableComponentUnits,
} from "./agent-session-sync-payload.js";
import {
  accumulatePreparedPayloads,
  isPendingChunkDiscard,
  type PendingChunks,
  type PreparedPayloadAccumulator,
  pendingChunkSendState,
} from "./agent-session-sync-pending-chunks.js";
import { pickReadyCandidates } from "./agent-session-sync-progress-counts.js";
import { dispatchRejectedAck } from "./agent-session-sync-rejection-dispatch.js";
import {
  collectIdsAtTimestamp,
  formatBytes,
} from "./agent-session-sync-service-helpers.js";
import type {
  AgentSessionSyncProgress,
  AgentSessionSyncServiceOptions,
  AgentSessionSyncStartOptions,
} from "./agent-session-sync-service-options.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";
import {
  logSyncPreSendDeferral,
  logSyncTickFailure,
} from "./agent-session-sync-tick-failure-log.js";
import { applyTransportErrorFold } from "./agent-session-sync-transport-error-fold.js";
import { TransportTimeoutBudget } from "./agent-session-sync-transport-timeout-budget.js";
import { isMultiPartSyncEnvelope } from "./agent-session-sync-validation-failure.js";
import {
  type BackfillQueueFeedContext,
  type BackfillQueueFeedState,
  feedIdsIntoBackfillQueue,
  injectIdsIntoLiveQueue,
} from "./backfill-queue-feed.js";
import { resolveCapturedPendingChunkTransition } from "./captured-pending-chunk-transition.js";
import { EmptySessionStoreAnnouncer } from "./empty-session-store-announcement.js";
import { runInitialBackfillWalk } from "./initial-backfill-walk.js";
import { operationEvidenceReplayTransition } from "./operation-evidence-replay-transition.js";
import { hydratePersistedCursorForPass } from "./persisted-cursor-hydration.js";
import { priorityUploadClaims } from "./priority-upload-claims.js";
import { createLongLivedSessionAttributionCache } from "./session-attribution-cache.js";
import {
  resolveSyncPayloadShapingPair,
  syncReasonForAckReason,
} from "./sync-failure-diagnostic.js";
import { SyncPollTimers } from "./sync-poll-timers.js";

const TAG = "agent-session-sync";
const agentSessionSyncLogDeps = {
  logError: (message: string) => gatewayLog.error(TAG, message),
  logInfo: (message: string) => gatewayLog.info(TAG, message),
  logWarn: (message: string) => gatewayLog.warn(TAG, message),
};

const SYNC_INTERVAL_MS = 5000;

export class AgentSessionSyncService {
  private readonly options: AgentSessionSyncServiceOptions;
  private readonly preparePayloads: AgentSessionPayloadPreparer;

  private readonly timers = new SyncPollTimers();
  private started = false;
  private syncing = false;
  private historicalBackfillEnabled = true;
  private activeSyncToken: symbol | null = null;
  private sourceStateGeneration = 0;
  private observedTopUpdatedAt: string | null = null;
  private observedIdsAtTopUpdatedAt = new Set<string>();

  private readonly queuedUpdatedAtById = new Map<string, string>();

  private initialBackfillPassRun = false;
  private readonly reconcileEvidenceReplay =
    operationEvidenceReplayTransition();

  private readonly outbox = createOutboxWriters(() => ({
    sourceKey:
      this.hydratedSourceKey ?? SessionSyncCapability.sourceKey(this.options),
    source: this.options.getSource?.() ?? null,
  }));

  private hydratedSourceKey: string | null = null;

  private sourceDerivedStateKey: string | null = null;
  private lastIncrementalBatchAttemptedAtMs = 0;
  private featureDisabledForSession = false;
  private firstAckReceived = false;
  private incrementalQueue: string[] = [];
  private readonly incrementalQueuedIds = new Set<string>();

  private consecutiveIncrementalPasses = 0;
  private backfillQueue: string[] = [];
  private readonly backfillQueuedIds = new Set<string>();

  private readonly attributionCache: SessionAttributionResolverCache =
    createLongLivedSessionAttributionCache();

  private readonly timeoutCountById = new Map<string, number>();
  private readonly rateLimitedCountById = new Map<string, number>();
  private readonly unknownAckReasonCountById = new Map<string, number>();
  private readonly ingestionFailedCountById = new Map<string, number>();

  private readonly laneStalledSinceMsById = new Map<string, number>();

  private readonly validationFailedCountById = new Map<string, number>();

  private readonly ackOmittedCountById = new Map<string, number>();

  private readonly validationBisectIds = new Set<string>();

  private readonly transportErrorCountById = new Map<string, number>();

  private readonly transportTimeoutBudget = new TransportTimeoutBudget();

  private readonly nextRetryAfterMs = new Map<string, number>();

  private readonly progressTally = new SessionProgressTally();

  private readonly sentinelRelease = new SentinelDeferralRelease();

  private readonly deadLetteredIds = new Map<string, number>();

  private readonly deadLetterCountById = new Map<string, number>();

  private readonly chunkValidationCycleById = new Map<string, number>();

  private readonly ackOmittedCycleById = new Map<string, number>();

  private deadLetterRevisitedThisIdleCycle = false;

  private outboxReconcileInFlight = false;

  private currentPassGuard: () => boolean = () => false;

  private currentPassIdentityGuard: () => boolean = () => false;

  private pendingChunks: PendingChunks | null = null;

  private readonly componentLane: AgentComponentSyncLane;

  private sessionSyncPromise: Promise<void> | null = null;

  private readonly pump = new SyncPassPump(gatewayLog, TAG);

  private readonly queueSizes = () => ({
    incremental: this.incrementalQueue.length,
    backfill: this.backfillQueue.length,
    deadLettered: this.deadLetteredIds.size,
  });

  private readonly folds = createSessionFoldRunners({
    sourceKey: () => SessionSyncCapability.sourceKey(this.options),
    nextRetryAfterMs: this.nextRetryAfterMs,
    rateLimitedCountById: this.rateLimitedCountById,
    timeoutCountById: this.timeoutCountById,
    unknownAckReasonCountById: this.unknownAckReasonCountById,
    ingestionFailedCountById: this.ingestionFailedCountById,
    laneStalledSinceMsById: this.laneStalledSinceMsById,
    validationFailedCountById: this.validationFailedCountById,
    chunkValidationCycleById: this.chunkValidationCycleById,
    validationBisectIds: this.validationBisectIds,
    clearFailureStateForId: (id) => this.clearFailureStateForId(id),
    markDeadLettered: (...args) => this.markDeadLettered(...args),
    dequeue: (syncMode, ids) => this.dequeue(syncMode, ids),
    ...this.outbox.slices.folds,
    queueSizes: this.queueSizes,
    ...agentSessionSyncLogDeps,
  });

  private readonly attempts = createSessionAttemptReporter({
    readOptions: () => this.options,
    readBudgets: () => ({
      ackTimeout: this.timeoutCountById,
      transportTimeout: this.transportTimeoutBudget.charges(),
      rateLimited: this.rateLimitedCountById,
      ingestionFailed: this.ingestionFailedCountById,
      validationFailed: this.validationFailedCountById,
      ackOmitted: this.ackOmittedCountById,
      transportError: this.transportErrorCountById,
    }),
    writeDurableRecord: agentSessionSyncLogDeps.logWarn,
  });

  /** ISS-14953: once per target per app run, so no reset clears it. */
  private readonly emptyStore = new EmptySessionStoreAnnouncer(
    () => this.options,
    {
      info: agentSessionSyncLogDeps.logInfo,
      warn: agentSessionSyncLogDeps.logWarn,
    }
  );

  constructor(options: AgentSessionSyncServiceOptions) {
    this.options = options;
    this.componentLane = new AgentComponentSyncLane(options, {
      getSourceStateGeneration: () => this.sourceStateGeneration,
      isStarted: () => this.started,
    });
    this.preparePayloads =
      options.preparePayloads ?? inProcessAgentSessionPayloadPreparer;
  }

  start(options: AgentSessionSyncStartOptions = {}): void {
    if (this.started) {
      return;
    }
    this.historicalBackfillEnabled = options.historicalBackfill ?? true;
    this.started = true;
    this.refresh();
  }

  stop(): void {
    this.started = false;
    this.timers.clearAll();
    const disposeResult = this.preparePayloads.dispose?.();
    if (disposeResult instanceof Promise) {
      disposeResult.catch(() => undefined);
    }
    this.resetSourceState();
  }

  getSyncProgress(): AgentSessionSyncProgress {
    return this.progressTally.sample({
      backfillQueue: this.backfillQueue,
      incrementalQueue: this.incrementalQueue,
      nextRetryAfterMs: this.nextRetryAfterMs,
      nowMs: Date.now(),
      hasPendingParts: this.pendingChunks !== null,
      sourceKey: SessionSyncCapability.sourceKey(this.options),
      hydratedSourceKey: this.hydratedSourceKey,
      initialBackfillPassRun: this.initialBackfillPassRun,
      deadLetteredSessions: this.deadLetteredIds.size,
      deadLetteredComponents: this.componentLane.deadLetteredCount,
    });
  }

  readDeadLetterState(id: string) {
    return classifyDeadLetteredSession(id, this.deadLetterLifecycleDeps());
  }

  readCursorBoundary(): SessionCursorBoundary | null {
    return this.cursor.readBoundary();
  }

  resetSourceState(): void {
    this.sourceStateGeneration += 1;
    this.activeSyncToken = null;
    this.syncing = false;
    this.pump.reset();

    this.componentLane.clearInFlightState();
    this.featureDisabledForSession = false;
    this.firstAckReceived = false;

    this.hydratedSourceKey = null;
    this.clearSourceDerivedState();
  }

  private clearSourceDerivedState(): void {
    this.observedTopUpdatedAt = null;
    this.observedIdsAtTopUpdatedAt = new Set<string>();
    this.initialBackfillPassRun = false;
    this.lastIncrementalBatchAttemptedAtMs = 0;
    this.consecutiveIncrementalPasses = 0;
    this.incrementalQueue = [];
    this.incrementalQueuedIds.clear();
    this.backfillQueue = [];
    this.backfillQueuedIds.clear();

    this.queuedUpdatedAtById.clear();
    this.cursor.reset();
    this.attributionCache.attributionByCwd.clear();
    this.attributionCache.repoFullNameByPath.clear();

    this.folds.resetForIdentity();

    this.ackOmittedCountById.clear();
    this.transportErrorCountById.clear();

    this.transportTimeoutBudget.clearAll();

    this.progressTally.reset();
    this.sentinelRelease.reset();
    this.deadLetteredIds.clear();

    this.deadLetterCountById.clear();
    this.ackOmittedCycleById.clear();
    this.deadLetterRevisitedThisIdleCycle = false;
    this.pendingChunks = null;
    this.timers.clearDrain();

    this.componentLane.clearCursorState();

    this.sourceDerivedStateKey = null;
  }

  refresh(): void {
    if (!this.started) {
      return;
    }
    if (!this.options.isHttpReady()) {
      this.featureDisabledForSession = false;
      this.firstAckReceived = false;
      this.lastIncrementalBatchAttemptedAtMs = 0;

      this.noteTransportLoss("cloud transport not ready");
    }
    if (!(this.shouldRun() || this.options.isHttpReady())) {
      this.timers.stopPoll();
      return;
    }
    this.pump.markTrigger(SyncPassTrigger.Refresh);
    this.ensureTimer();
    void this.syncOnce();
  }

  notifyLocalSessionActivity(): void {
    if (!(this.started && (this.shouldRun() || this.options.isHttpReady()))) {
      return;
    }
    this.pump.markTrigger(SyncPassTrigger.WorkArrival);

    this.ensureTimer();
    if (this.syncing) {
      this.pump.requestWhileRunning();
      return;
    }
    this.schedulePendingPartDrain();
  }

  noteSessionSealed(id: string): void {
    const released = this.sentinelRelease.release(id, {
      nextRetryAfterMs: this.nextRetryAfterMs,
      pinnedChunkSessionId: this.pendingChunks?.sessionId ?? null,
      passSeq: this.pump.passesAdmitted(),
    });
    if (released) {
      this.notifyLocalSessionActivity();
    }
  }

  private backfillQueueFeedState(): BackfillQueueFeedState {
    return {
      backfillQueue: this.backfillQueue,
      backfillQueuedIds: this.backfillQueuedIds,
      incrementalQueuedIds: this.incrementalQueuedIds,
      deadLetteredIds: this.deadLetteredIds,
    };
  }

  injectBackfillIds(
    ids: readonly string[],
    capturedSourceKey: string | null
  ): void {
    const ctx: BackfillQueueFeedContext = {
      ...this.backfillQueueFeedState(),
      hydratedSourceKey: this.hydratedSourceKey,
      resolveSyncSourceKey: () => SessionSyncCapability.sourceKey(this.options),
      recoverDeadLetteredId: (id) => {
        this.deadLetteredIds.delete(id);
        this.clearFailureStateForId(id);
        void this.outbox.reEnqueue(id);
      },
      resetDeadLetterRevisitGuard: () => {
        this.deadLetterRevisitedThisIdleCycle = false;
      },
      nudgeAfterInject: () => {
        if (this.started && this.shouldRun()) {
          this.pump.markTrigger(SyncPassTrigger.WorkArrival);
          this.ensureTimer();
          void this.syncOnce();
        }
      },
    };
    injectIdsIntoLiveQueue(ctx, ids, capturedSourceKey, (message) =>
      gatewayLog.info(TAG, message)
    );
  }

  private shouldRun(): boolean {
    return sessionLaneMayRun({
      options: this.options,
      firstAckReceived: this.firstAckReceived,
      featureDisabledForSession: this.featureDisabledForSession,
    });
  }

  private ensureTimer(): void {
    this.timers.startPoll(SYNC_INTERVAL_MS, () => {
      this.pump.markTrigger(SyncPassTrigger.Poll);
      void this.syncOnce();
    });
  }

  private schedulePendingPartDrain(): void {
    if (!this.started) {
      return;
    }

    this.pump.markTrigger(SyncPassTrigger.AckContinue);
    this.timers.scheduleDrain(() => {
      void this.syncSessionsOnce();
    });
  }

  private scheduleImmediateDrainIfReadyWorkRemains(): void {
    if (this.timers.drainScheduled || !this.started) {
      return;
    }
    const nowMs = Date.now();
    const hasReadyWork =
      this.pendingChunks !== null ||
      this.selectReadyCandidates(this.backfillQueue, 1, nowMs).length > 0 ||
      this.selectReadyCandidates(this.incrementalQueue, 1, nowMs).length > 0;
    if (!hasReadyWork) {
      return;
    }
    this.schedulePendingPartDrain();
  }

  whenComponentSyncSettled(): Promise<void> {
    return this.componentLane.whenSettled();
  }

  noteLaneRecoverySignal(): void {
    this.componentLane.noteRecoverySignal();
    this.folds.noteLaneRecoverySignal();
  }

  noteCredentialsRefreshed(): void {
    this.folds.noteCredentialsRefreshed();
  }

  private syncOnce(): Promise<void> {
    void this.componentLane.syncOnce();
    return this.syncSessionsOnce();
  }

  private syncSessionsOnce(): Promise<void> {
    if (this.syncing || !this.shouldRun() || this.folds.heldEnvironmentally()) {
      return Promise.resolve();
    }

    const run = this.runSessionSyncPass(this.pump.admit()).finally(() => {
      if (this.sessionSyncPromise === run) {
        this.sessionSyncPromise = null;
      }
    });
    this.sessionSyncPromise = run;
    return run;
  }

  async whenSessionSyncSettled(): Promise<void> {
    while (this.sessionSyncPromise) {
      await this.sessionSyncPromise;
    }
  }

  private async runSessionSyncPass(pass: SyncPassRun): Promise<void> {
    const syncToken = Symbol("agent-session-sync");
    const sourceStateGeneration = this.sourceStateGeneration;
    this.activeSyncToken = syncToken;
    this.syncing = true;

    const passIdentity = createSyncPassIdentityGuard({
      isActivePass: () =>
        this.activeSyncToken === syncToken &&
        this.sourceStateGeneration === sourceStateGeneration &&
        this.started,
      shouldRun: () => this.shouldRun(),
      readLiveSourceKey: () => SessionSyncCapability.sourceKey(this.options),
    });
    const isCurrentSourceState = passIdentity.isCurrentSourceState;
    this.currentPassGuard = isCurrentSourceState;
    this.currentPassIdentityGuard = passIdentity.isCurrentSourceIdentity;

    try {
      await this.options.waitForBackgroundSlot?.();
      if (!isCurrentSourceState()) {
        return;
      }

      const injectedSource = this.options.getSource?.() ?? null;
      if (!injectedSource) {
        return;
      }
      pass.noteStarted();

      let syncMode: AgentSessionSyncMode | null = null;
      let syncIds: string[] = [];
      let batch: AgentSessionSyncBatch | null = null;
      let accumulatedBytes = 0;

      let unsendableComponentUnits: UnsendableComponentUnits | undefined;

      let drainingPendingChunkTail = false;

      let capturedDataSyncLevel: DataSyncLevel | undefined;

      const syncCapabilities = SessionSyncCapability.capture(this.options);
      let sendCompress = syncCapabilities.compression;
      const sizer = syncPayloadSizerFor(sendCompress);

      const activityChunkingSupported = syncCapabilities.activityChunking;

      const prRefChunkingSupported = syncCapabilities.prRefChunking;
      const monitoredActivitySupported = syncCapabilities.monitoredActivity;
      await this.reconcileEvidenceReplay(
        injectedSource,
        passIdentity.capturedSourceKey,
        this.options,
        syncCapabilities
      );
      if (!isCurrentSourceState()) {
        return;
      }

      this.outbox.repairOwedTilings(activityChunkingSupported);

      const pendingTransition = resolveCapturedPendingChunkTransition(
        this.pendingChunks,
        syncCapabilities,
        this.options.getDataSyncLevel?.()
      );
      if (isPendingChunkDiscard(pendingTransition)) {
        this.pendingChunks = null;
        applyPendingChunkDiscard(
          pendingTransition,
          this.folds.validationFailureDeps(),
          this.dispositionDeps()
        );
        return;
      }

      if (pendingTransition.kind === "send") {
        drainingPendingChunkTail = true;
        if (pendingTransition.isLast) {
          this.pendingChunks = null;
        }
        const drain = pendingChunkSendState(pendingTransition);
        ({ sendCompress, batch, accumulatedBytes, syncMode, syncIds } = drain);
        unsendableComponentUnits = pendingTransition.unsendableComponentUnits;
        gatewayLog.info(TAG, drain.logLine);
      } else {
        const source = injectedSource;
        try {
          const hydrated = await this.hydratePersistedCursorIfNeeded(
            source,
            isCurrentSourceState
          );

          if (!(hydrated && isCurrentSourceState())) {
            return;
          }
          await this.initializeBackfillQueueIfNeeded(source, passIdentity);
          await this.enqueueIncrementalUpdates(source, isCurrentSourceState);

          this.noteFeedPhaseDone(isCurrentSourceState);

          const nowMs = Date.now();

          recoverExpiredDeadLetters(nowMs, this.deadLetterLifecycleDeps());

          this.reconcilePendingOutboxIfIdle(source);

          promoteDeadLetterIfIdle(this.deadLetterLifecycleDeps());

          const selection = selectDrainCandidates({
            nowMs,
            incrementalQueue: this.incrementalQueue,
            backfillQueue: this.backfillQueue,
            lastIncrementalBatchAttemptedAtMs:
              this.lastIncrementalBatchAttemptedAtMs,
            consecutiveIncrementalPasses: this.consecutiveIncrementalPasses,
            pickReady: (queue, limit, at) =>
              this.selectReadyCandidates(queue, limit, at),
            validationBisectIds: this.validationBisectIds,
          });
          this.consecutiveIncrementalPasses = advanceIncrementalPassCount(
            this.consecutiveIncrementalPasses,
            selection.syncMode
          );
          if (selection.incrementalAttemptedAtMs !== null) {
            this.lastIncrementalBatchAttemptedAtMs =
              selection.incrementalAttemptedAtMs;
          }
          if (!selection.syncMode || selection.candidateIds.length === 0) {
            await this.emptyStore.announceIfEmpty({
              source,
              isCurrentSourceState,
              noteSent: () => pass.noteOutcome(SyncPassOutcome.Sent),
            });
            return;
          }
          syncMode = selection.syncMode;

          const hydratableCandidateIds =
            await this.selectHydratableCandidateIds(
              source,
              syncMode,
              selection.candidateIds,
              sendCompress
            );
          if (hydratableCandidateIds.length === 0) {
            return;
          }

          const hydration = await hydrateSyncCandidates(
            source,
            hydratableCandidateIds,
            this.attributionCache,
            monitoredActivitySupported
          );

          const attemptedCandidateIds = hydration.attemptedIds;
          let candidateSessions: SyncedAgentSession[] = hydration.sessions;
          if (!isCurrentSourceState()) {
            return;
          }

          const hydratedIds = new Set(
            candidateSessions.map((session) => session.externalSessionId)
          );
          const unhydratedIds = attemptedCandidateIds.filter(
            (id) => !hydratedIds.has(id)
          );
          if (unhydratedIds.length > 0) {
            await resolveEmptyHydration(
              {
                syncMode,
                ids: unhydratedIds,
                backoffMs: UNCONFIRMED_ABSENCE_BACKOFF_MS,
                source,
              },
              this.dispositionDeps()
            );
            if (!isCurrentSourceState()) {
              return;
            }
          }
          if (candidateSessions.length === 0) {
            return;
          }

          candidateSessions = screenUploadableCandidates(
            {
              syncMode,
              sessions: candidateSessions,
              identity: this.options.getSyncIdentity?.() ?? null,
            },
            this.dispositionDeps()
          );
          if (candidateSessions.length === 0) {
            return;
          }

          const sessions: SyncedAgentSession[] = [];
          syncIds = [];
          const batchId = randomUUID();
          const selectedSyncMode = syncMode;
          capturedDataSyncLevel = this.options.getDataSyncLevel?.();
          const buildBatch = (
            batchSessions: SyncedAgentSession[]
          ): AgentSessionSyncBatch =>
            buildAgentSessionSyncBatch({
              batchId,
              syncMode: selectedSyncMode,
              sessions: batchSessions,
              compress: sendCompress,
              dataSyncLevel: capturedDataSyncLevel,
            });

          const prepStartedMs = Date.now();
          const { prepared: preparedPayloads, failures: prepFailures } =
            await prepareCandidatePayloadsIsolated(
              this.preparePayloads,
              candidateSessions,
              SESSION_PAYLOAD_CONTENT_BYTE_CAP,
              sendCompress,
              syncCapabilities,
              capturedDataSyncLevel
            );

          if (!isCurrentSourceState()) {
            return;
          }
          if (prepFailures.length > 0) {
            handlePreparationFailures(
              {
                chargeTransportError: (sessionId, error) =>
                  this.handleTransportError(
                    selectedSyncMode,
                    [sessionId],
                    0,
                    error
                  ),
                emitBatchTelemetry: (event) =>
                  this.options.onSyncBatchTelemetry?.(event),
              },
              prepFailures,
              prepStartedMs
            );
          }

          candidateSessions = [];

          const acc: PreparedPayloadAccumulator = {
            sessions,
            syncIds,
            accumulatedBytes,
            pendingChunks: this.pendingChunks,
          };
          accumulatePreparedPayloads(acc, preparedPayloads, {
            syncMode: selectedSyncMode,
            sendCompress,
            activityChunked: activityChunkingSupported,
            prRefChunked: prRefChunkingSupported,
            monitoredActivityIncluded: monitoredActivitySupported,
            tokenEventOwnerIncluded: syncCapabilities.tokenEventOwner,
            operationEvidencePaging: syncCapabilities.operationEvidencePaging,
            operationEvidenceUnboundedPaging:
              syncCapabilities.operationEvidenceUnboundedPaging === true,
            dataSyncLevel: capturedDataSyncLevel,
            sizer,
            byteCap: SESSION_PAYLOAD_BYTE_CAP,
            buildBatch,
            deadLetter: (sessionId, payloadBytes) =>
              deadLetterOversizedLocalSession(
                { syncMode: selectedSyncMode, sessionId, payloadBytes },
                this.dispositionDeps()
              ),
            logChunking: (sessionId, payloadBytes, chunkCount) =>
              gatewayLog.info(
                TAG,
                `chunking oversized session ${sessionId} (~${formatBytes(payloadBytes)}) into ` +
                  `${chunkCount} chunks of <=${formatBytes(SESSION_PAYLOAD_BYTE_CAP)}`
              ),
          });

          accumulatedBytes = acc.accumulatedBytes;
          this.pendingChunks = acc.pendingChunks;
          unsendableComponentUnits = acc.unsendableComponentUnits;
          if (!batch) {
            batch = buildBatch(sessions);
          }
        } finally {
          await source.close?.();
        }
      }

      if (!(batch && syncMode) || syncIds.length === 0) {
        return;
      }
      if (!isCurrentSourceState()) {
        gatewayLog.debug(
          TAG,
          "skipping agent-session sync batch from a stale dashboard source"
        );
        return;
      }

      const preSendDeferral = resolvePreSendDeferral({
        isPendingChunkDrain: pendingTransition.kind === "send",
        captured: { ...syncCapabilities, compression: sendCompress },
        current: SessionSyncCapability.capture(this.options),
        capturedDataSyncLevel,
        currentDataSyncLevel: this.options.getDataSyncLevel?.(),
      });
      if (preSendDeferral) {
        if (isEvidencePagingDeferral(preSendDeferral)) {
          this.pendingChunks = null;
        }
        logSyncPreSendDeferral(TAG, preSendDeferral, syncIds.length);
        return;
      }

      const sendStartedMs = Date.now();

      const strippedIds = tilingStrippedSessionIds(batch.sessions);
      const tilingStrippedSessionCount = strippedIds.length;

      const freshestUpdatedAtMs = resolveFreshestUpdatedAtMs(batch.sessions);

      pass.noteOutcome(SyncPassOutcome.Sent);
      let ack: DesktopAgentSessionsAck;
      this.progressTally.noteSending(syncIds);
      try {
        ack = await this.options.sendBatch(batch, { compress: sendCompress });
      } catch (sendError) {
        const attemptBefore = this.attempts.failureCountFor(
          SyncReason.TransportError,
          syncIds
        );

        const hadPinnedChunkTail = this.pendingChunks !== null;
        const deadLettered = this.handleTransportError(
          syncMode,
          syncIds,
          accumulatedBytes,
          sendError
        );

        this.attempts.report({
          attemptBefore,
          batchId: batch.batchId,
          outcome: deadLettered
            ? DesktopSyncBatchOutcome.DeadLetter
            : DesktopSyncBatchOutcome.Failure,
          reason: SyncReason.TransportError,
          payloadBytes: accumulatedBytes,
          sessionIds: syncIds,
          ...resolveSyncPayloadShapingPair({
            drainingPendingChunkTail,
            hasPinnedChunkTail: hadPinnedChunkTail,
            chunkTailDiscarded: drainingPendingChunkTail && hadPinnedChunkTail,
            activityTilingStripped: tilingStrippedSessionCount > 0,
          }),
          tilingStrippedSessionCount,
          latencyMs: Math.max(0, Date.now() - sendStartedMs),
        });
        if (drainingPendingChunkTail) {
          this.pendingChunks = null;
        }
        throw sendError;
      }

      const latencyMs = Math.max(0, Date.now() - sendStartedMs);

      if (!passIdentity.isCurrentSourceIdentity()) {
        gatewayLog.debug(
          TAG,
          "ignoring agent-session batch ack from a stale dashboard source"
        );
        return;
      }
      await this.handleBatchAck(
        syncMode,
        syncIds,
        batch.sessionCount,
        accumulatedBytes,
        ack,
        latencyMs,
        isMultiPartSyncEnvelope(batch),
        {
          batchId: batch.batchId,
          drainingPendingChunkTail,
          tilingStrippedSessionIds: strippedIds,
          freshestUpdatedAtMs,
          unsendableComponentUnits,
          priorityUploadClaims: priorityUploadClaims(batch.sessions),
        }
      );
    } catch (error) {
      pass.noteOutcome(
        logSyncTickFailure(TAG, error)
          ? SyncPassOutcome.Failed
          : SyncPassOutcome.Abandoned
      );
    } finally {
      if (this.activeSyncToken === syncToken) {
        this.activeSyncToken = null;
        this.syncing = false;
        this.progressTally.noteSending([]);
      }

      pass.finish();

      if (this.pump.takeFollowUp() && this.started) {
        this.schedulePendingPartDrain();
      }
    }
  }

  private selectHydratableCandidateIds(
    source: AgentSessionSyncSource,
    syncMode: AgentSessionSyncMode,
    candidateIds: string[],
    compress: boolean
  ): Promise<string[]> {
    return selectHydratableCandidateIds(source, candidateIds, compress, {
      contentByteCap: SESSION_PAYLOAD_CONTENT_BYTE_CAP,
      deadLetterOversized: (id, payloadBytes) =>
        deadLetterOversizedLocalSession(
          { syncMode, sessionId: id, payloadBytes },
          this.dispositionDeps()
        ),
    });
  }

  private initializeBackfillQueueIfNeeded(
    source: AgentSessionSyncSource,
    passIdentity: SyncPassIdentityGuard
  ): Promise<void> {
    return runInitialBackfillWalk({
      source,
      isCurrentSourceState: passIdentity.isCurrentSourceState,
      isCurrentSourceIdentity: passIdentity.isCurrentSourceIdentity,
      historicalBackfillEnabled: this.historicalBackfillEnabled,
      readObservedTopUpdatedAt: () => this.observedTopUpdatedAt,
      markInitialPassRun: () => {
        this.initialBackfillPassRun = true;
      },
      seedObservedTop: (rows) => {
        this.observedTopUpdatedAt = rows[0].updated_at;
        this.observedIdsAtTopUpdatedAt = collectIdsAtTimestamp(
          rows,
          this.observedTopUpdatedAt
        );
        return this.observedIdsAtTopUpdatedAt.size;
      },
      enqueueBackfillRows: (rows) => {
        this.progressTally.noteRowsRead(rows);
        const newlyQueued: string[] = [];
        for (const row of rows) {
          if (this.backfillQueuedIds.has(row.id)) {
            continue;
          }
          this.backfillQueuedIds.add(row.id);
          this.backfillQueue.push(row.id);
          this.queuedUpdatedAtById.set(row.id, row.updated_at);
          newlyQueued.push(row.id);
        }
        return newlyQueued;
      },
      resetDeadLetterRevisit: () => {
        this.deadLetterRevisitedThisIdleCycle = false;
      },
      resolveSourceKey: () =>
        this.hydratedSourceKey ?? SessionSyncCapability.sourceKey(this.options),
      seedThenPersistInitialBackfill: (sourceKey, ids, isCurrentIdentity) =>
        this.cursor.seedThenPersistInitialBackfill(
          sourceKey,
          ids,
          isCurrentIdentity
        ),
      logInfo: (message) => gatewayLog.info(TAG, message),
    });
  }

  private enqueueIncrementalUpdates(
    source: AgentSessionSyncSource,
    isCurrentSourceState: () => boolean
  ): Promise<void> {
    return runIncrementalUpdatePass({
      source,
      isCurrentSourceState,
      observedTopUpdatedAt: this.observedTopUpdatedAt,
      observedIdsAtTopUpdatedAt: this.observedIdsAtTopUpdatedAt,
      readQueueState: () => ({
        incrementalQueue: this.incrementalQueue,
        incrementalQueuedIds: this.incrementalQueuedIds,
        backfillQueuedIds: this.backfillQueuedIds,
        queuedUpdatedAtById: this.queuedUpdatedAtById,
      }),
      onNewWorkQueued: () => {
        this.deadLetterRevisitedThisIdleCycle = false;
      },
      noteRowsRead: (rows) => this.progressTally.noteRowsRead(rows),
      enqueueOutbox: (ids) =>
        this.outbox.enqueue(ids, AgentSessionSyncClass.Incremental),
      rePendOutbox: (ids) => this.outbox.rePend(ids),
      adoptWatermark: ({ nextTopUpdatedAt, nextTopIds }) => {
        this.observedTopUpdatedAt = nextTopUpdatedAt;
        this.observedIdsAtTopUpdatedAt = nextTopIds;
      },
    });
  }

  private hydratePersistedCursorIfNeeded(
    source: AgentSessionSyncSource,
    isCurrentSourceState: () => boolean
  ): Promise<boolean> {
    return hydratePersistedCursorForPass({
      source,
      isCurrentSourceState,
      resolveLiveSourceKey: () => SessionSyncCapability.sourceKey(this.options),
      readContract: () => SessionSyncCapability.contract(this.options),
      readHydratedSourceKey: () => this.hydratedSourceKey,
      setHydratedSourceKey: (sourceKey) => {
        this.hydratedSourceKey = sourceKey;

        if (sourceKey === null) {
          this.progressTally.dropStartupCatchUp();
        }
      },
      readSourceDerivedStateKey: () => this.sourceDerivedStateKey,
      setSourceDerivedStateKey: (sourceKey) => {
        this.sourceDerivedStateKey = sourceKey;
      },
      clearSourceDerivedState: () => this.clearSourceDerivedState(),
      syncOptions: this.options,
      applyResumedCursor: (observedTopUpdatedAt, observedIdsAtTopUpdatedAt) => {
        this.observedTopUpdatedAt = observedTopUpdatedAt;
        this.observedIdsAtTopUpdatedAt = new Set(observedIdsAtTopUpdatedAt);

        this.cursor.noteResumedFrom(observedTopUpdatedAt);
      },
      adoptLaneRun: this.folds.adoptLaneRun,
      deadLetteredIds: this.deadLetteredIds,
      enforceDeadLetterCap: () =>
        enforceDeadLetterCap(this.deadLetterLifecycleDeps()),
      dispositionDeps: () => this.dispositionDeps(),
      retryCounters: {
        ackOmitted: this.ackOmittedCountById,
        ackTimeout: this.timeoutCountById,
        ingestionFailed: this.ingestionFailedCountById,
        rateLimited: this.rateLimitedCountById,
        unknownAckReason: this.unknownAckReasonCountById,
        validationFailed: this.validationFailedCountById,
        nextRetryAfterMs: this.nextRetryAfterMs,
        laneStalledSinceMsById: this.laneStalledSinceMsById,
        deadLetterRecoveryCountById: this.deadLetterCountById,
        ackOmittedCycleById: this.ackOmittedCycleById,
      },
      ...agentSessionSyncLogDeps,
    }).then((hydrated) => hydrated && !this.folds.heldEnvironmentally());
  }

  private readonly cursor = createSessionCursorPersister(
    () => ({
      historicalBackfillEnabled: this.historicalBackfillEnabled,
      sourceKey: this.hydratedSourceKey,
      source: this.options.getSource?.() ?? null,
      contract: SessionSyncCapability.contract(this.options),
      unackedIds: collectOwedIds(
        this.incrementalQueue,
        this.backfillQueue,
        this.pendingChunks?.sessionId ?? null
      ),
      queuedUpdatedAtById: this.queuedUpdatedAtById,
      observedTopUpdatedAt: this.observedTopUpdatedAt,
      observedIdsAtTopUpdatedAt: this.observedIdsAtTopUpdatedAt,
      deadLetteredIds: this.deadLetteredIds.keys(),
    }),
    (message) => gatewayLog.warn(TAG, message),
    AgentSessionSyncClass.Backfill
  );

  private selectReadyCandidates(
    queue: readonly string[],
    limit: number,
    nowMs: number
  ): string[] {
    return pickReadyCandidates({
      queue,
      limit,
      nowMs,
      nextRetryAfterMs: this.nextRetryAfterMs,
    });
  }

  private async handleBatchAck(
    syncMode: AgentSessionSyncMode,
    ids: string[],
    sessionCount: number,
    payloadBytes: number,
    ack: DesktopAgentSessionsAck,
    latencyMs: number,

    multiPartEnvelope: boolean,
    attempt: SentBatchAttempt
  ): Promise<void> {
    if (ack.accepted) {
      this.firstAckReceived = true;
      this.transportTimeoutBudget.noteVerifiedAck();

      const hasMoreChunks =
        this.pendingChunks !== null &&
        ids.length === 1 &&
        this.pendingChunks.sessionId === ids[0];
      await processAcceptedAck(
        acceptedAckInput({
          syncMode,
          ids,
          sessionCount,
          payloadBytes,
          latencyMs,
          hasMoreChunks,
          pendingChunkCount: this.pendingChunks?.chunks.length ?? null,
          acceptedSessionIds: ack.acceptedSessionIds,
          attempt,
        }),
        {
          rowState: {
            timeoutCountById: this.timeoutCountById,
            rateLimitedCountById: this.rateLimitedCountById,
            unknownAckReasonCountById: this.unknownAckReasonCountById,
            ingestionFailedCountById: this.ingestionFailedCountById,
            laneStalledSinceMsById: this.laneStalledSinceMsById,
            validationFailedCountById: this.validationFailedCountById,
            ackOmittedCountById: this.ackOmittedCountById,
            validationBisectIds: this.validationBisectIds,
            transportErrorCountById: this.transportErrorCountById,
            clearTransportTimeoutBudgetFor: (id) =>
              this.transportTimeoutBudget.clearFor(id),
            nextRetryAfterMs: this.nextRetryAfterMs,
            deadLetterCountById: this.deadLetterCountById,
            chunkValidationCycleById: this.chunkValidationCycleById,
            ackOmittedCycleById: this.ackOmittedCycleById,
            deadLetteredIds: this.deadLetteredIds,
          },
          ...this.outbox.slices.acceptedAck,
          clearLaneGiveUp: this.folds.clearLaneGiveUp,
          sourceStateGeneration: () => this.sourceStateGeneration,
          isStarted: () => this.started,
          isCurrentSourceIdentity: () => this.currentPassIdentityGuard(),

          dequeue: (mode, ackedIds) => {
            this.progressTally.noteDelivered(ackedIds);
            this.dequeue(mode, ackedIds);
          },
          persistCursorIfCaughtUp: () => this.cursor.persistIfAdvanced(),
          applyBoundedFold: (config) => this.folds.applyBoundedFold(config),
          deadLetteredCount: () => this.deadLetteredIds.size,

          resetDeadLetterRevisitAfterDrainedAck: () =>
            resetDeadLetterRevisitAfterDrainedAck(
              this.deadLetterLifecycleDeps()
            ),
          queueSizes: this.queueSizes,
          discardPendingChunkTail: () => {
            this.pendingChunks = null;
          },
          schedulePendingPartDrain: () => this.schedulePendingPartDrain(),
          scheduleImmediateDrainIfReadyWorkRemains: () =>
            this.scheduleImmediateDrainIfReadyWorkRemains(),
          emitTelemetry: (event) => this.options.onSyncBatchTelemetry?.(event),
          reportFreshnessAnomaly: reportFreshestSessionLagAnomaly,
          ...agentSessionSyncLogDeps,
        }
      );
      return;
    }

    let chunkTailDiscarded = false;
    if (this.pendingChunks && ids.includes(this.pendingChunks.sessionId)) {
      gatewayLog.warn(
        TAG,
        `discarding ${this.pendingChunks.chunks.length} remaining chunk(s) for session ${this.pendingChunks.sessionId} after batch failure (${ack.reason})`
      );
      this.pendingChunks = null;
      chunkTailDiscarded = true;
    }

    const deadLetteredCountBefore = this.deadLetteredIds.size;

    const failureReason = syncReasonForAckReason(ack.reason);
    const attemptBefore = this.attempts.failureCountFor(failureReason, ids);

    await dispatchRejectedAck(
      { ack, ids, syncMode, payloadBytes, multiPartEnvelope },
      {
        nextRetryAfterMs: this.nextRetryAfterMs,
        applyBoundedFold: (config) => this.folds.applyBoundedFold(config),
        validationFailureDeps: () => this.folds.validationFailureDeps(),
        applyLaneStallFold: (config) => this.folds.applyLaneStall(config),
        transportTimeoutFoldPolicy: () =>
          this.transportTimeoutBudget.foldPolicy(),

        deferLaneEnvironmental: this.folds.deferLaneEnvironmental,
        noteLaneAnswered: this.folds.noteLaneAnswered,
        noteTransportLoss: (cause) => this.noteTransportLoss(cause),
        pauseForFeatureDisabled: () => {
          this.featureDisabledForSession = true;
          this.timers.stopPoll();
        },
        ...agentSessionSyncLogDeps,
      }
    );

    this.options.onBatchOutcome?.({
      outcome: DesktopSyncBatchOutcome.Failure,

      reason: ack.reason,
      syncMode,
      sessionCount,
      payloadBytes,
    });

    this.attempts.report({
      attemptBefore,
      batchId: attempt.batchId,
      outcome:
        this.deadLetteredIds.size > deadLetteredCountBefore
          ? DesktopSyncBatchOutcome.DeadLetter
          : DesktopSyncBatchOutcome.Failure,
      reason: failureReason,
      payloadBytes,
      sessionIds: ids,
      ...resolveSyncPayloadShapingPair({
        drainingPendingChunkTail: attempt.drainingPendingChunkTail,
        hasPinnedChunkTail: this.pendingChunks !== null,
        chunkTailDiscarded,
        activityTilingStripped: attempt.tilingStrippedSessionIds.length > 0,
      }),
      tilingStrippedSessionCount: attempt.tilingStrippedSessionIds.length,
      latencyMs,
    });

    if (this.deadLetteredIds.size > deadLetteredCountBefore) {
      this.cursor.persistIfAdvanced();

      this.scheduleImmediateDrainIfReadyWorkRemains();
    }
  }

  private handleTransportError(
    syncMode: AgentSessionSyncMode,
    ids: string[],
    payloadBytes: number,
    error: unknown
  ): boolean {
    return applyTransportErrorFold(
      {
        syncMode,
        ids,
        payloadBytes,
        error,
        maxConsecutive: MAX_CONSECUTIVE_TRANSPORT_ERRORS,
      },
      {
        transportErrorCountById: this.transportErrorCountById,

        clearRetryStateForId: (id) => this.clearFailureStateForId(id),
        markDeadLettered: (...args) => this.markDeadLettered(...args),
        discardPendingChunksFor: (deadLettered) => {
          if (
            this.pendingChunks &&
            deadLettered.includes(this.pendingChunks.sessionId)
          ) {
            this.pendingChunks = null;
          }
        },
        dequeue: (mode, deadLettered) => this.dequeue(mode, deadLettered),
        queueSizes: this.queueSizes,
        persistCursorIfCaughtUp: () => this.cursor.persistIfAdvanced(),
        scheduleImmediateDrainIfReadyWorkRemains: () =>
          this.scheduleImmediateDrainIfReadyWorkRemains(),
        noteTransportLoss: (cause) => this.noteTransportLoss(cause),
        deferLaneEnvironmental: this.folds.deferLaneEnvironmental,
        ...agentSessionSyncLogDeps,
      }
    );
  }

  private clearFailureStateForId(id: string): void {
    this.timeoutCountById.delete(id);
    this.rateLimitedCountById.delete(id);
    this.unknownAckReasonCountById.delete(id);
    this.ingestionFailedCountById.delete(id);

    this.laneStalledSinceMsById.delete(id);
    this.validationFailedCountById.delete(id);

    this.ackOmittedCountById.delete(id);

    this.validationBisectIds.delete(id);
    this.transportErrorCountById.delete(id);

    this.transportTimeoutBudget.clearFor(id);
    this.nextRetryAfterMs.delete(id);
  }

  private noteTransportLoss(cause: string): void {
    this.transportTimeoutBudget.noteLoss(cause, (message) =>
      gatewayLog.info(TAG, message)
    );
  }

  private markDeadLettered(
    id: string,
    recoverable: boolean,
    reason: string,
    attemptCount = 0,
    permanentAttemptCount: number | null = null
  ): void {
    markDeadLettered(
      id,
      recoverable,
      reason,
      attemptCount,
      permanentAttemptCount,
      this.deadLetterLifecycleDeps()
    );
  }

  private reconcilePendingOutboxIfIdle(source: AgentSessionSyncSource): void {
    void reconcilePendingOutboxIfIdle(
      {
        enabled: this.historicalBackfillEnabled,
        sourceKey: this.hydratedSourceKey,
        hasPendingChunks: this.pendingChunks !== null,
        inFlight: this.outboxReconcileInFlight,
        setInFlight: (value) => {
          this.outboxReconcileInFlight = value;
        },
        hasProbe: Boolean(source.loadPendingOutboxIds),
        loadPendingIds: (key) => source.loadPendingOutboxIds?.(key),
      },
      this.dispositionDeps()
    );
  }

  private deadLetterLifecycleDeps(): DeadLetterLifecycleDeps {
    return {
      deadLetteredIds: this.deadLetteredIds,
      deadLetterCountById: this.deadLetterCountById,
      chunkValidationCycleById: this.chunkValidationCycleById,
      ackOmittedCycleById: this.ackOmittedCycleById,
      backfillQueue: this.backfillQueue,
      backfillQueuedIds: this.backfillQueuedIds,
      incrementalQueue: this.incrementalQueue,
      incrementalQueuedIds: this.incrementalQueuedIds,
      hasPendingChunks: () => this.pendingChunks !== null,
      isHistoricalBackfillEnabled: () => this.historicalBackfillEnabled,
      wasDeadLetterRevisitedThisIdleCycle: () =>
        this.deadLetterRevisitedThisIdleCycle,
      setDeadLetterRevisitedThisIdleCycle: (revisited) => {
        this.deadLetterRevisitedThisIdleCycle = revisited;
      },
      clearFailureStateForId: (id) => this.clearFailureStateForId(id),
      recordOutboxDeadLetter: (...args) => this.outbox.deadLetter(...args),
      recordOutboxReEnqueue: (id) => this.outbox.reEnqueue(id),
      ...agentSessionSyncLogDeps,
    };
  }

  private dispositionDeps(): SessionDispositionDeps {
    return {
      nextRetryAfterMs: this.nextRetryAfterMs,
      noteSentinelDeferred: (ids) =>
        this.progressTally.noteOngoing(
          this.sentinelRelease.note(
            ids,
            this.nextRetryAfterMs,
            this.pump.passesAdmitted()
          )
        ),
      clearFailureStateForId: (id) => this.clearFailureStateForId(id),
      markDeadLettered: (...args) => this.markDeadLettered(...args),
      dequeue: (syncMode, ids) => this.dequeue(syncMode, ids),
      queueSizes: this.queueSizes,
      ...agentSessionSyncLogDeps,
      emitDeadLetterTelemetry: (input) =>
        this.options.onSyncBatchTelemetry?.(input),
      persistCursorIfCaughtUp: () => this.cursor.persistIfAdvanced(),
      scheduleImmediateDrainIfReadyWorkRemains: () =>
        this.scheduleImmediateDrainIfReadyWorkRemains(),
      isTracked: (id) =>
        this.backfillQueuedIds.has(id) ||
        this.incrementalQueuedIds.has(id) ||
        this.deadLetteredIds.has(id),
      feedIntoBackfillQueue: (ids) =>
        feedIdsIntoBackfillQueue(this.backfillQueueFeedState(), ids),
      onDurableWorkQueued: () => {
        this.deadLetterRevisitedThisIdleCycle = false;
      },

      parkForeignOutboxRows: () => {
        const source = this.options.getSource?.() ?? null;
        if (source && this.hydratedSourceKey) {
          void adoptStrandedOutboxRows(
            source,
            this.hydratedSourceKey,
            this.options
          );
        }
      },

      markOutboxWithheld: (ids) => this.outbox.markWithheld(ids),
      isCurrentSourceState: this.currentPassGuard,
      readSourceKey: () => this.hydratedSourceKey,
    };
  }

  private dequeue(syncMode: AgentSessionSyncMode, ids: string[]): void {
    const incremental = syncMode === AgentSessionSyncMode.Incremental;
    const remaining = dequeueOwedIds(
      incremental ? this.incrementalQueue : this.backfillQueue,
      incremental ? this.incrementalQueuedIds : this.backfillQueuedIds,
      this.queuedUpdatedAtById,
      ids
    );
    if (incremental) {
      this.incrementalQueue = remaining;
    } else {
      this.backfillQueue = remaining;
    }

    const settled = ids.filter((id) => !this.isQueued(id));
    this.progressTally.noteDeparted(settled, this.deadLetteredIds);
    this.sentinelRelease.forget(settled);
  }

  private isQueued(id: string): boolean {
    return this.incrementalQueuedIds.has(id) || this.backfillQueuedIds.has(id);
  }

  private noteFeedPhaseDone(isCurrentSourceState: () => boolean): void {
    const sourceKey = this.hydratedSourceKey;
    if (sourceKey && this.initialBackfillPassRun && isCurrentSourceState()) {
      this.progressTally.noteFed(sourceKey, () =>
        collectOwedIds(
          this.incrementalQueue,
          this.backfillQueue,
          this.pendingChunks?.sessionId ?? null
        )
      );
    }
  }
}
