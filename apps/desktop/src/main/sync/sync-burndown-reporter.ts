import {
  areAllLanesFullySynced,
  classifyLaneDrainState,
  formatAllLanesVerdictLine,
  formatLaneBurndownLine,
  formatLaneDrainedWithDeadLettersLine,
  formatLaneFullySyncedLine,
  formatLaneRemainingUnknownLine,
  OldestPendingBasis as OldestPendingBasisValues,
  remainderIsMeasured,
  type SyncBurndownSnapshot,
  type SyncLaneBurndown,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
  SyncLaneRemainderBasis,
} from "../../shared/sync-burndown-contract.js";
import type { SessionCursorBoundary } from "../agent-sync/agent-session-sync-cursor-prefix.js";
import type { OutboxResumeOutcome } from "../agent-sync/session-outbox-engine-state.js";
import { SessionResumeHealth } from "../agent-sync/session-resume-health.js";
import type {
  SyncBurndownQuery,
  SyncBurndownStoreSample,
} from "../database/sync-burndown-store.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type {
  LaneActivity,
  SyncBurndownLaneInput,
} from "./sync-burndown-lane-input.js";
import {
  type SyncLaneStallReport,
  SyncLaneStallWatcher,
} from "./sync-burndown-stall-detectors.js";

export const SYNC_BURNDOWN_INTERVAL_MS = 60_000;

export type SyncBurndownSource = {
  readSyncBurndown?: (
    query: SyncBurndownQuery
  ) => Promise<SyncBurndownStoreSample>;
};

export const SyncBurndownLogLevel = {
  Info: "info",
  Warn: "warn",
} as const;
export type SyncBurndownLogLevel =
  (typeof SyncBurndownLogLevel)[keyof typeof SyncBurndownLogLevel];

export type SyncBurndownReporterOptions = {
  getSource: () => SyncBurndownSource | null;
  getSessionSourceKey: () => string | null;
  getInvocationSourceKey: () => string | null;
  invocationTemplateSourceKey: string;
  getComponentSourceKey: () => string | null;
  getTranscriptComputeTargetId: () => string | null;
  getIdentity: () => SignedInUserIdentity | null;
  readSessionCursorBoundary?: () => SessionCursorBoundary | null;
  isSessionLaneRunning: () => boolean;
  isInvocationLaneRunning: () => boolean;
  isTranscriptLaneRunning: () => boolean;
  isComponentLaneRunning: () => boolean;
  isLaneDeliveryConsented: (lane: SyncLaneId) => boolean;
  log: (level: SyncBurndownLogLevel, message: string) => void;
  onLaneStall?: (report: SyncLaneStallReport) => void;
  onSample?: (snapshot: SyncBurndownSnapshot) => void;
  intervalMs?: number;
  now?: () => Date;
};

type SyncBurndownScope = {
  sessionSourceKey: string | null;
  invocationSourceKey: string | null;
  componentSourceKey: string | null;
  transcriptComputeTargetId: string | null;
  identity: SignedInUserIdentity | null;
};

function isSameScope(a: SyncBurndownScope, b: SyncBurndownScope): boolean {
  return (
    a.sessionSourceKey === b.sessionSourceKey &&
    a.invocationSourceKey === b.invocationSourceKey &&
    a.componentSourceKey === b.componentSourceKey &&
    a.transcriptComputeTargetId === b.transcriptComputeTargetId &&
    a.identity?.userId === b.identity?.userId &&
    a.identity?.organizationId === b.identity?.organizationId
  );
}

function ageMsFrom(iso: string | null, nowMs: number): number | null {
  if (iso === null) {
    return null;
  }
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return null;
  }
  return Math.max(0, nowMs - parsed);
}

function positiveDelta(
  previous: number | null | undefined,
  current: number
): number {
  if (previous === null || previous === undefined) {
    return 0;
  }
  return Math.max(0, previous - current);
}

export class SyncBurndownReporter {
  private readonly options: SyncBurndownReporterOptions;
  private timer: NodeJS.Timeout | null = null;
  private started = false;
  private sampling = false;
  private previous: SyncBurndownSnapshot | null = null;
  private previousStore: SyncBurndownStoreSample | null = null;
  private previousAllSynced: boolean | null = null;
  private readonly emittedState = new Map<SyncLaneId, SyncLaneDrainState>();
  private readonly everRunningLanes = new Set<SyncLaneId>();
  private readonly stallWatcher: SyncLaneStallWatcher;
  private sessionBatchSuccesses = 0;
  private sessionBytesSent = 0;
  private sessionRowsCleared: number | null = null;
  private invocationPartsSent = 0;
  private componentRecordsSent = 0;
  private readonly sessionResumeHealth = new SessionResumeHealth();
  private previousScope: SyncBurndownScope | null = null;
  private lifecycle = 0;

  constructor(options: SyncBurndownReporterOptions) {
    this.options = options;
    this.stallWatcher = new SyncLaneStallWatcher({
      warn: (message) => options.log(SyncBurndownLogLevel.Warn, message),
      onLaneStall: options.onLaneStall,
      isLaneDeliveryConsented: (lane) => options.isLaneDeliveryConsented(lane),
      intervalMs: () => options.intervalMs ?? SYNC_BURNDOWN_INTERVAL_MS,
    });
  }

  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.lifecycle += 1;
    const intervalMs = this.options.intervalMs ?? SYNC_BURNDOWN_INTERVAL_MS;
    this.timer = setInterval(() => {
      this.sampleOnce().catch(() => undefined);
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.started = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.lifecycle += 1;
    this.previous = null;
    this.previousStore = null;
    this.previousScope = null;
    this.previousAllSynced = null;
    this.emittedState.clear();
    this.everRunningLanes.clear();
    this.stallWatcher.clear();
    this.sessionResumeHealth.clear();
    this.resetActivityCounters();
  }

  recordSessionResumeOutcome(outcome: OutboxResumeOutcome): void {
    this.sessionResumeHealth.record(outcome);
  }

  recordSessionBatch(input: {
    accepted: boolean;
    payloadBytes: number;
    durablyClearedRows?: number;
  }): void {
    if (Number.isFinite(input.payloadBytes) && input.payloadBytes > 0) {
      this.sessionBytesSent += input.payloadBytes;
    }
    if (!input.accepted) {
      return;
    }
    this.sessionBatchSuccesses += 1;
    const clearedRows = input.durablyClearedRows;
    if (
      typeof clearedRows === "number" &&
      Number.isFinite(clearedRows) &&
      clearedRows >= 0
    ) {
      this.sessionRowsCleared = (this.sessionRowsCleared ?? 0) + clearedRows;
    }
  }

  recordInvocationPartSent(): void {
    this.invocationPartsSent += 1;
  }

  recordComponentRecordsSent(count: number): void {
    if (Number.isFinite(count) && count > 0) {
      this.componentRecordsSent += count;
    }
  }

  async sampleOnce(): Promise<void> {
    if (this.sampling) {
      return;
    }
    const source = this.options.getSource();
    if (!source?.readSyncBurndown) {
      return;
    }
    this.sampling = true;
    const lifecycle = this.lifecycle;
    const scope: SyncBurndownScope = {
      sessionSourceKey: this.options.getSessionSourceKey(),
      invocationSourceKey: this.options.getInvocationSourceKey(),
      componentSourceKey: this.options.getComponentSourceKey(),
      transcriptComputeTargetId: this.options.getTranscriptComputeTargetId(),
      identity: this.options.getIdentity(),
    };
    try {
      const store = await source.readSyncBurndown({
        sessionSourceKey: scope.sessionSourceKey,
        invocationSourceKey: scope.invocationSourceKey,
        invocationTemplateSourceKey: this.options.invocationTemplateSourceKey,
        componentSourceKey: scope.componentSourceKey,
        transcriptComputeTargetId: scope.transcriptComputeTargetId,
        identity: scope.identity,
        nowIso: (this.options.now?.() ?? new Date()).toISOString(),
      });
      if (lifecycle !== this.lifecycle) {
        return;
      }
      if (
        this.previousScope !== null &&
        !isSameScope(this.previousScope, scope)
      ) {
        this.discardCrossTargetBaselines();
      }
      const snapshot = this.buildSnapshot(store, scope);
      this.emit(snapshot);
      this.previous = snapshot;
      this.previousStore = store;
      this.previousScope = scope;
      this.resetActivityCounters();
    } catch {
    } finally {
      this.sampling = false;
    }
  }

  getLatestSnapshot(): SyncBurndownSnapshot | null {
    if (this.previous === null || this.previousScope === null) {
      return null;
    }
    const current: SyncBurndownScope = {
      sessionSourceKey: this.options.getSessionSourceKey(),
      invocationSourceKey: this.options.getInvocationSourceKey(),
      componentSourceKey: this.options.getComponentSourceKey(),
      transcriptComputeTargetId: this.options.getTranscriptComputeTargetId(),
      identity: this.options.getIdentity(),
    };
    return isSameScope(this.previousScope, current) ? this.previous : null;
  }

  private resetActivityCounters(): void {
    this.sessionBatchSuccesses = 0;
    this.sessionBytesSent = 0;
    this.sessionRowsCleared = null;
    this.invocationPartsSent = 0;
    this.componentRecordsSent = 0;
  }

  private discardCrossTargetBaselines(): void {
    this.previous = null;
    this.previousStore = null;
    this.previousAllSynced = null;
    this.emittedState.clear();
    this.stallWatcher.clear();
    this.resetActivityCounters();
  }

  private buildSnapshot(
    store: SyncBurndownStoreSample,
    scope: SyncBurndownScope
  ): SyncBurndownSnapshot {
    const now = this.options.now?.() ?? new Date();
    const nowMs = now.getTime();
    const sessionCursor =
      scope.sessionSourceKey === null
        ? undefined
        : store.cursorsBySourceKey[scope.sessionSourceKey];
    const componentCursor =
      scope.componentSourceKey === null
        ? undefined
        : store.cursorsBySourceKey[scope.componentSourceKey];

    const lanes: SyncLaneBurndown[] = [
      this.buildSessionLane(
        store,
        nowMs,
        { durable: sessionCursor, sourceKey: scope.sessionSourceKey },
        deadLetteredBasisFor(
          scope.sessionSourceKey,
          SyncLaneDeadLetteredBasis.QueueStatusCount
        )
      ),
      this.buildInvocationLane(
        store,
        nowMs,
        deadLetteredBasisFor(
          scope.invocationSourceKey,
          SyncLaneDeadLetteredBasis.QueueStatusCount
        )
      ),
      this.buildTranscriptLane(store, nowMs),
      this.buildComponentLane(
        store,
        nowMs,
        componentCursor,
        deadLetteredBasisFor(
          scope.componentSourceKey,
          SyncLaneDeadLetteredBasis.AbandonedIdLedger
        )
      ),
    ];
    return { sampledAtIso: now.toISOString(), lanes };
  }

  private buildSessionLane(
    store: SyncBurndownStoreSample,
    nowMs: number,
    cursor: {
      durable:
        | { observedTopUpdatedAt: string | null; updatedAt: string }
        | undefined;
      sourceKey: string | null;
    },
    deadLetteredBasis: SyncLaneDeadLetteredBasis
  ): SyncLaneBurndown {
    const counts = store.sessionOutbox;
    const boundary = this.options.readSessionCursorBoundary?.() ?? null;
    const activity: LaneActivity = {
      workCompleted: this.sessionBatchSuccesses,
      bytesSent: this.sessionBytesSent,
      queueRowsCleared: this.sessionRowsCleared,
    };
    return this.finishLane({
      lane: SyncLaneId.SessionMetadata,
      running: this.options.isSessionLaneRunning(),
      remainderBasis: counts.remainderBasis,
      itemsRemaining: counts.pending,
      readyItemsRemaining: counts.readyPending,
      unmeasuredRows: counts.unmeasuredRows,
      bytesRemaining: null,
      chunksRemaining: null,
      deadLetteredCount: counts.deadLettered,
      deadLetteredBasis,
      resumeBlocked: this.sessionResumeHealth.isResumeBlocked(),
      oldestPendingSinceIso: counts.oldestPendingSinceIso,
      oldestPendingBasis: OldestPendingBasisValues.PendingSince,
      tracksDurableCursor: true,
      cursorValue: cursor.durable?.observedTopUpdatedAt ?? null,
      cursorWrittenAtIso: cursor.durable?.updatedAt ?? null,
      cursorBoundaryValue:
        boundary?.sourceKey === cursor.sourceKey ? boundary.value : null,
      activity,
      nowMs,
      parkedCount: counts.parkedPending,
      withheldCount: counts.withheld,
    });
  }

  private buildInvocationLane(
    store: SyncBurndownStoreSample,
    nowMs: number,
    deadLetteredBasis: SyncLaneDeadLetteredBasis
  ): SyncLaneBurndown {
    const counts = store.invocationOutbox;
    const itemsRemaining = counts.pendingParts + counts.pendingTemplateSessions;
    return this.finishLane({
      lane: SyncLaneId.InvocationParts,
      running: this.options.isInvocationLaneRunning(),
      remainderBasis: counts.remainderBasis,
      itemsRemaining,
      itemsRemainingIsLowerBound: counts.pendingTemplateSessionsTruncated,
      readyItemsRemaining: counts.readyPending + counts.pendingTemplateSessions,
      unmeasuredRows: counts.unmeasuredRows,
      bytesRemaining: counts.pendingPayloadBytes,
      chunksRemaining: counts.pendingParts,
      deadLetteredCount: counts.deadLettered,
      deadLetteredBasis,
      resumeBlocked: false,
      oldestPendingSinceIso: counts.oldestPendingSinceIso,
      oldestPendingBasis: OldestPendingBasisValues.PendingSince,
      tracksDurableCursor: false,
      cursorValue: null,
      cursorWrittenAtIso: null,
      activity: {
        workCompleted: this.invocationPartsSent,
        bytesSent: null,
      },
      nowMs,
      withheldCount: counts.withheld,
    });
  }

  private buildTranscriptLane(
    store: SyncBurndownStoreSample,
    nowMs: number
  ): SyncLaneBurndown {
    const counts = store.transcript;
    const previous = this.previousStore?.transcript;
    return this.finishLane({
      lane: SyncLaneId.TranscriptArchive,
      running: this.options.isTranscriptLaneRunning(),
      remainderBasis: SyncLaneRemainderBasis.Counted,
      itemsRemaining: counts.inFlightFiles + counts.strandedIdleFiles,
      unmeasuredRows: counts.unmeasuredRows,
      bytesRemaining: counts.bytesRemaining,
      chunksRemaining: null,
      deadLetteredCount: counts.deadFiles,
      deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
      resumeBlocked: false,
      oldestPendingSinceIso: counts.oldestInFlightUpdatedAtIso,
      oldestPendingBasis: OldestPendingBasisValues.LastStateChange,
      tracksDurableCursor: false,
      cursorValue: null,
      cursorWrittenAtIso: null,
      activity: {
        workCompleted: positiveDelta(
          previous?.inFlightFiles,
          counts.inFlightFiles
        ),
        bytesSent: positiveDelta(
          previous?.bytesRemaining,
          counts.bytesRemaining
        ),
      },
      nowMs,
    });
  }

  private buildComponentLane(
    store: SyncBurndownStoreSample,
    nowMs: number,
    cursor:
      | { observedTopUpdatedAt: string | null; updatedAt: string }
      | undefined,
    deadLetteredBasis: SyncLaneDeadLetteredBasis
  ): SyncLaneBurndown {
    const counts = store.componentInventory;
    return this.finishLane({
      lane: SyncLaneId.ComponentInventory,
      running: this.options.isComponentLaneRunning(),
      remainderBasis: counts.remainderBasis,
      itemsRemaining: counts.rowsRemaining,
      bytesRemaining: null,
      chunksRemaining: null,
      deadLetteredCount: counts.deadLetteredCount,
      deadLetteredBasis,
      resumeBlocked: false,
      oldestPendingSinceIso: null,
      oldestPendingBasis: OldestPendingBasisValues.NoPerItemTimestamp,
      tracksDurableCursor: true,
      cursorValue: cursor?.observedTopUpdatedAt ?? null,
      cursorWrittenAtIso: cursor?.updatedAt ?? null,
      activity: {
        workCompleted: this.componentRecordsSent,
        bytesSent: null,
      },
      nowMs,
    });
  }

  private finishLane(input: SyncBurndownLaneInput): SyncLaneBurndown {
    if (input.running) {
      this.everRunningLanes.add(input.lane);
    }
    const unmeasuredRows = input.unmeasuredRows ?? 0;
    const measured = remainderIsMeasured(input.remainderBasis);
    const itemsRemaining = measured ? input.itemsRemaining : null;
    const readyItemsRemaining = measured
      ? (input.readyItemsRemaining ?? null)
      : null;
    const parkedCount = measured ? (input.parkedCount ?? null) : null;
    const withheldCount = measured ? (input.withheldCount ?? null) : null;
    const state = classifyLaneDrainState({
      started: this.everRunningLanes.has(input.lane),
      gateOpen: input.running,
      resumeBlocked: input.resumeBlocked,
      itemsRemaining,
      deadLetteredCount: input.deadLetteredCount,
      deadLetteredBasis: input.deadLetteredBasis,
      unmeasuredRows,
    });
    return {
      lane: input.lane,
      state,
      resumeBlocked: input.resumeBlocked,
      itemsRemaining,
      itemsRemainingIsLowerBound: input.itemsRemainingIsLowerBound ?? false,
      readyItemsRemaining,
      unmeasuredRows,
      bytesRemaining: measured ? input.bytesRemaining : null,
      chunksRemaining: measured ? input.chunksRemaining : null,
      deadLetteredCount: input.deadLetteredCount,
      deadLetteredBasis: input.deadLetteredBasis,
      remainderBasis: input.remainderBasis,
      oldestPendingSinceIso: input.oldestPendingSinceIso,
      oldestPendingBasis: input.oldestPendingBasis,
      oldestPendingAgeMs: ageMsFrom(input.oldestPendingSinceIso, input.nowMs),
      tracksDurableCursor: input.tracksDurableCursor,
      durableCursorValue: input.cursorValue,
      durableCursorWrittenAtIso: input.cursorWrittenAtIso,
      durableCursorAgeMs: ageMsFrom(input.cursorWrittenAtIso, input.nowMs),
      cursorBoundaryValue: input.cursorBoundaryValue ?? null,
      workCompletedSincePrevious: input.activity.workCompleted,
      bytesSentSincePrevious: input.activity.bytesSent,
      queueRowsClearedSincePrevious: input.activity.queueRowsCleared ?? null,
      parkedCount,
      withheldCount,
    };
  }

  private emit(snapshot: SyncBurndownSnapshot): void {
    this.options.onSample?.(snapshot);
    for (const lane of snapshot.lanes) {
      this.emitLane(lane);
    }
    this.emitAllLanesVerdict(snapshot);
  }

  private emitLane(lane: SyncLaneBurndown): void {
    const previousState = this.emittedState.get(lane.lane);
    const stateChanged = previousState !== lane.state;
    if (stateChanged || lane.state === SyncLaneDrainState.Draining) {
      this.options.log(SyncBurndownLogLevel.Info, formatLaneBurndownLine(lane));
    }
    if (stateChanged) {
      this.emitLaneVerdict(lane);
      this.emittedState.set(lane.lane, lane.state);
    }
    this.stallWatcher.observe({
      previous:
        this.previous?.lanes.find((entry) => entry.lane === lane.lane) ?? null,
      current: lane,
    });
  }

  private emitLaneVerdict(lane: SyncLaneBurndown): void {
    if (lane.state === SyncLaneDrainState.Drained) {
      this.options.log(
        SyncBurndownLogLevel.Info,
        formatLaneFullySyncedLine(lane)
      );
      return;
    }
    if (lane.state === SyncLaneDrainState.DrainedWithDeadLetters) {
      this.options.log(
        SyncBurndownLogLevel.Warn,
        formatLaneDrainedWithDeadLettersLine(lane)
      );
      return;
    }
    if (lane.state === SyncLaneDrainState.RemainingUnknown) {
      this.options.log(
        SyncBurndownLogLevel.Warn,
        formatLaneRemainingUnknownLine(lane)
      );
    }
  }

  private emitAllLanesVerdict(snapshot: SyncBurndownSnapshot): void {
    const allSynced = areAllLanesFullySynced(snapshot.lanes);
    if (allSynced === this.previousAllSynced) {
      return;
    }
    this.previousAllSynced = allSynced;
    this.options.log(
      allSynced ? SyncBurndownLogLevel.Info : SyncBurndownLogLevel.Warn,
      formatAllLanesVerdictLine(snapshot.lanes)
    );
  }
}

function deadLetteredBasisFor(
  sourceKey: string | null,
  measured: SyncLaneDeadLetteredBasis
): SyncLaneDeadLetteredBasis {
  return sourceKey === null ? SyncLaneDeadLetteredBasis.Unmeasured : measured;
}
