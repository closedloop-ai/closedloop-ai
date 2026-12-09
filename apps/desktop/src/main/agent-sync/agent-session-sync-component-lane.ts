import { randomUUID } from "node:crypto";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  AgentSessionSyncMode,
  type SyncedComponent,
} from "@repo/api/src/types/agent-session";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import {
  createTransitionLogger,
  errorMessage,
} from "../diagnostics/component-sync-diagnostics.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { LaneEnvironmentalDeferGate } from "../sync/lane-environmental-defer.js";
import { LocalReadFailedRead } from "../telemetry/local-read-failed-diagnostics.js";
import { reportLocalReadFailed } from "../telemetry/local-read-failed-telemetry.js";
import { seedTrackerFromPersistedDeadLetters } from "./agent-component-dead-letter-persistence.js";
import { recoverDeadLettersOnDrainedCursor } from "./agent-component-drained-cursor-recovery.js";
import { ComponentLaneGiveUp } from "./agent-component-lane-give-up.js";
import {
  advanceComponentCursor,
  buildComponentBoundaryKey,
  type ComponentCursorPersistObserver,
  ComponentCursorPersistOutcome,
  ComponentSendFailureOutcome,
  ComponentSyncDeadLetterTracker,
  ComponentSyncSendOutcome,
  type ComponentSyncSendResult,
  handleComponentSendFailure,
  persistComponentCursorPosition,
} from "./agent-component-sync-dead-letter.js";
import {
  type AgentComponentSyncLaneHost,
  type AgentComponentSyncLaneOptions,
  type ComponentCursorPersistAttempt,
  type ComponentSendOutcomeInput,
  CursorHydration,
} from "./agent-component-sync-lane-contract.js";
import {
  AgentComponentUnreadableRowSweep,
  reportUnreadableOrderingKeys,
} from "./agent-component-unreadable-row-sweep.js";
import type {
  AgentComponentCursorRow,
  AgentSessionSyncSource,
  DesktopAgentComponentsPayload,
  PersistedSyncState,
} from "./agent-session-sync-source.js";
import {
  AGENT_COMPONENT_BATCH_SIZE,
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
  buildAgentComponentSyncSourceKey,
} from "./agent-session-sync-source.js";
import { buildComponentCursorPersist } from "./component-cursor-persist.js";
import { componentInventoryBatchEvent } from "./sync-lane-cloud-health.js";

const TAG = "agent-session-sync";

export class AgentComponentSyncLane {
  private readonly options: AgentComponentSyncLaneOptions;
  private readonly host: AgentComponentSyncLaneHost;

  private watermark: string | null = null;
  private lastId: string | null = null;

  private hydratedSourceKey: string | null = null;

  private cursorSourceKey: string | null = null;

  private syncing = false;

  private syncPromise: Promise<void> | null = null;

  private readonly diag = createTransitionLogger(
    TAG,
    (message) => `component sync lane: ${message}`
  );

  private readonly deadLetters = new ComponentSyncDeadLetterTracker();
  /** ISS-11446: finds unreadable rows the keyset has already passed. */
  private readonly unreadableRowSweep = new AgentComponentUnreadableRowSweep();

  private readonly environmentalDefer = new LaneEnvironmentalDeferGate();

  private readonly giveUpStamp = new ComponentLaneGiveUp({
    gate: this.environmentalDefer,
    getSource: () => this.options.getSource?.() ?? null,

    diag: createTransitionLogger(
      TAG,
      (message) => `component sync lane: ${message}`
    ),
  });

  private staleDurableCursor = false;

  private cursorAttemptSeq = 0;

  private pendingCursorPersist: ComponentCursorPersistAttempt | null = null;

  private cursorPersistSettle: Promise<void> | null = null;

  private readonly persistDiag = createTransitionLogger(
    TAG,
    (message) => `component sync lane: ${message}`
  );

  constructor(
    options: AgentComponentSyncLaneOptions,
    host: AgentComponentSyncLaneHost
  ) {
    this.options = options;
    this.host = host;
  }

  get deadLetteredCount(): number {
    return this.deadLetters.size;
  }

  get hasStaleDurableCursor(): boolean {
    return this.staleDurableCursor;
  }

  syncOnce(): Promise<void> {
    const { sendComponents, listComponentCursorRows, loadComponentRows } =
      this.options;
    if (!(sendComponents && listComponentCursorRows && loadComponentRows)) {
      return Promise.resolve();
    }

    if (this.giveUpStamp.holdTick(Date.now())) {
      return Promise.resolve();
    }

    if (this.environmentalDefer.isDeferred(Date.now())) {
      return Promise.resolve();
    }

    if (this.syncing) {
      return this.syncPromise ?? Promise.resolve();
    }
    this.syncing = true;
    const run = (async () => {
      try {
        await this.run(
          sendComponents,
          listComponentCursorRows,
          loadComponentRows
        );
      } finally {
        this.syncing = false;

        this.reconcileGiveUpStamp();
      }
    })().finally(() => {
      if (this.syncPromise === run) {
        this.syncPromise = null;
      }
    });
    this.syncPromise = run;
    return run;
  }

  async whenSettled(): Promise<void> {
    while (this.syncPromise) {
      await this.syncPromise;
    }
  }

  clearInFlightState(): void {
    this.syncing = false;
    this.syncPromise = null;
  }

  noteRecoverySignal(): boolean {
    return this.environmentalDefer.noteRecoverySignal();
  }

  private reconcileGiveUpStamp(): void {
    const computeTargetId = this.options.getSyncComputeTargetId?.() ?? null;
    if (!computeTargetId) {
      return;
    }
    const sourceKey = buildAgentComponentSyncSourceKey(computeTargetId);
    if (this.hydratedSourceKey !== sourceKey) {
      return;
    }
    this.giveUpStamp.reconcile(sourceKey);
  }

  clearCursorState(): void {
    this.watermark = null;
    this.lastId = null;
    this.hydratedSourceKey = null;
    this.deadLetters.clear();
    this.unreadableRowSweep.reset();

    this.environmentalDefer.reset();

    this.giveUpStamp.clearIdentity();

    this.staleDurableCursor = false;
    this.dropCursorIdentity();
  }

  async whenCursorPersistSettled(): Promise<void> {
    while (this.cursorPersistSettle) {
      const settle = this.cursorPersistSettle;
      await settle;
      if (this.cursorPersistSettle === settle) {
        this.cursorPersistSettle = null;
      }
    }
  }

  private async run(
    sendComponents: NonNullable<
      AgentComponentSyncLaneOptions["sendComponents"]
    >,
    listComponentCursorRows: NonNullable<
      AgentComponentSyncLaneOptions["listComponentCursorRows"]
    >,
    loadComponentRows: NonNullable<
      AgentComponentSyncLaneOptions["loadComponentRows"]
    >
  ): Promise<void> {
    const source = this.options.getSource?.() ?? null;
    const computeTargetId = this.options.getSyncComputeTargetId?.() ?? null;
    if (!computeTargetId) {
      this.diag.note(
        "warn",
        "no-compute-target",
        "no compute target yet (offline / pre-auth); nothing uploaded"
      );
      return;
    }
    const sourceKey = buildAgentComponentSyncSourceKey(computeTargetId);

    const componentGeneration = this.host.getSourceStateGeneration();

    const isCurrentComponentState = () =>
      this.host.getSourceStateGeneration() === componentGeneration &&
      this.host.isStarted() &&
      (this.options.getSyncComputeTargetId?.() ?? null) === computeTargetId;

    const sendAttempt: typeof sendComponents = (payload) => {
      this.giveUpStamp.noteSendAttempt(Date.now());
      return sendComponents(payload);
    };

    if (sourceKey !== this.hydratedSourceKey) {
      const hydration = await this.hydrateCursorFor(sourceKey, source);
      if (hydration === CursorHydration.ReadFailed) {
        this.chargeLocalReadFailure(sourceKey, isCurrentComponentState);
        return;
      }

      if (this.giveUpStamp.holdTick(Date.now())) {
        return;
      }
    }

    const sinceTs = this.watermark ?? "";
    const sinceId = this.lastId ?? "";
    let cursorRows: AgentComponentCursorRow[];
    try {
      cursorRows = await listComponentCursorRows(
        sinceTs,
        sinceId,
        AGENT_COMPONENT_BATCH_SIZE
      );
    } catch (error) {
      this.diag.note(
        "warn",
        "cursor-read-failed",
        `component cursor read failed: ${errorMessage(error)}`
      );
      reportLocalReadFailed(LocalReadFailedRead.ComponentCursorRead, error);
      this.chargeLocalReadFailure(sourceKey, isCurrentComponentState);
      return;
    }
    if (cursorRows.length === 0) {
      this.retryPendingCursorPersist(sourceKey);
      // ISS-11446: a row that became unreadable behind the cursor is handed to
      // the dead-letter re-drive below; the keyset can never select it again.
      await this.unreadableRowSweep.sweep({
        nowMs: Date.now(),
        listRows: this.options.listUnreadableComponentCursorRows,
        deadLetters: this.deadLetters,
        diag: this.diag,
        isCurrent: isCurrentComponentState,
      });

      await recoverDeadLettersOnDrainedCursor(
        {
          deadLetters: this.deadLetters,
          giveUpStamp: this.giveUpStamp,
          environmentalDefer: this.environmentalDefer,
          diag: this.diag,
          onBatchTelemetry: this.options.onComponentSyncBatchTelemetry,
          persistDeadLetterSnapshot: (key: string) =>
            this.persistDeadLetterSnapshot(key),
        },
        {
          sendComponents: sendAttempt,
          loadComponentRows,
          isCurrent: isCurrentComponentState,
          sinceTs,
          sinceId,
          sourceKey,
        }
      );
      return;
    }

    const batchRows = cursorRows.slice(0, AGENT_COMPONENT_BATCH_SIZE);
    const batchIds = batchRows.map((r) => r.id);
    reportUnreadableOrderingKeys(this.diag, batchRows);
    let components: SyncedComponent[];
    try {
      components = await loadComponentRows(batchIds);
    } catch (error) {
      this.diag.note(
        "warn",
        "load-rows-failed",
        `loading ${batchIds.length} component row(s) failed: ${errorMessage(
          error
        )}`
      );
      reportLocalReadFailed(LocalReadFailedRead.ComponentRowsLoad, error);
      this.chargeLocalReadFailure(sourceKey, isCurrentComponentState);
      return;
    }
    if (components.length === 0) {
      this.diag.note(
        "warn",
        "load-rows-empty",
        `cursor returned ${batchIds.length} id(s) but row load returned 0 rows`
      );
      return;
    }

    const payload: DesktopAgentComponentsPayload = {
      schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
      batchId: randomUUID(),
      syncMode: AgentSessionSyncMode.Incremental,
      componentCount: components.length,
      components,
    };

    if (!isCurrentComponentState()) {
      this.diag.note(
        "info",
        "gate-closed-pre-send",
        `egress gate closed or target changed before sending ${components.length} component(s); skipping this batch`
      );
      return;
    }
    let sendResult: ComponentSyncSendResult;
    try {
      sendResult = await sendAttempt(payload);
    } catch (error) {
      if (isCurrentComponentState()) {
        this.giveUpStamp.noteEnvironmentalOutcome(
          this.environmentalDefer.noteEnvironmentalFailure(Date.now()),
          SyncReason.TransportError
        );
      }
      this.diag.note(
        "warn",
        "send-threw",
        `sendComponents threw for ${components.length} component(s): ${errorMessage(
          error
        )}`
      );
      return;
    }

    if (!isCurrentComponentState()) {
      return;
    }
    this.applySendOutcome({
      sendResult,
      boundaryKey: buildComponentBoundaryKey(sinceTs, sinceId),
      lastRow: batchRows.at(-1),
      batchIds,

      tombstonedIds: new Set(
        batchRows.filter((row) => row.uninstalled_at).map((row) => row.id)
      ),
      componentCount: components.length,
      sourceKey,
      source,
    });
  }

  private applyCursorAdvance(
    sourceKey: string,
    lastRow: AgentComponentCursorRow,
    source: AgentSessionSyncSource | null
  ): void {
    const persistSource = this.options.getSource?.() ?? source;

    this.cursorSourceKey = sourceKey;
    const next = advanceComponentCursor(
      {
        watermark: this.watermark,
        lastId: this.lastId,
      },
      lastRow,
      sourceKey,
      buildComponentCursorPersist(persistSource),

      this.deadLetters.deadLetterState(),

      this.beginCursorPersistAttempt(
        sourceKey,
        lastRow.last_seen_at ?? "",
        lastRow.id
      )
    );
    this.watermark = next.watermark;
    this.lastId = next.lastId;
  }

  private beginCursorPersistAttempt(
    sourceKey: string,
    watermark: string,
    lastId: string
  ): ComponentCursorPersistObserver {
    const supersededSeq = this.cursorAttemptSeq;
    const supersededSettle = this.cursorPersistSettle;
    this.cursorAttemptSeq += 1;
    const attempt: ComponentCursorPersistAttempt = {
      sourceKey,
      seq: this.cursorAttemptSeq,
      watermark,
      lastId,
    };
    let release: () => void = () => undefined;
    const settle = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.cursorPersistSettle = settle;
    return (outcome, error) => {
      if (outcome === ComponentCursorPersistOutcome.Unchanged) {
        if (this.cursorAttemptSeq === attempt.seq) {
          this.cursorAttemptSeq = supersededSeq;
          this.cursorPersistSettle = supersededSettle;
        }
        release();
        return;
      }
      this.noteCursorPersistOutcome(attempt, outcome, error);
      if (this.cursorPersistSettle === settle) {
        this.cursorPersistSettle = null;
      }
      release();
    };
  }

  private noteCursorPersistOutcome(
    attempt: ComponentCursorPersistAttempt,
    outcome: ComponentCursorPersistOutcome,
    error?: unknown
  ): void {
    if (
      attempt.seq !== this.cursorAttemptSeq ||
      attempt.sourceKey !== this.cursorSourceKey
    ) {
      return;
    }
    if (outcome === ComponentCursorPersistOutcome.Persisted) {
      this.staleDurableCursor = false;
      this.pendingCursorPersist = null;
      this.persistDiag.set("ok");
      return;
    }
    this.staleDurableCursor = true;

    this.pendingCursorPersist = attempt;
    if (outcome === ComponentCursorPersistOutcome.Unavailable) {
      this.persistDiag.note(
        "warn",
        "cursor-persist-unavailable",
        "keyset advanced with no durable persist available; the cursor on disk is now BEHIND this lane and a restart will re-walk from it"
      );
      return;
    }
    this.persistDiag.note(
      "warn",
      "cursor-persist-failed",
      `durable cursor persist failed: ${errorMessage(error)}; the cursor on disk is now BEHIND this lane and a restart will re-walk from it`
    );
  }

  private retryPendingCursorPersist(sourceKey: string): void {
    const pending = this.pendingCursorPersist;
    if (!pending || pending.sourceKey !== sourceKey) {
      return;
    }
    persistComponentCursorPosition(
      buildComponentCursorPersist(this.options.getSource?.() ?? null),
      sourceKey,
      {
        watermark: pending.watermark,
        lastId: pending.lastId,
        deadLetters: this.deadLetters.deadLetterState(),
      },
      this.beginCursorPersistAttempt(
        sourceKey,
        pending.watermark,
        pending.lastId
      )
    );
  }

  private persistDeadLetterSnapshot(sourceKey: string): void {
    const watermark = this.watermark ?? "";
    const lastId = this.lastId ?? "";
    persistComponentCursorPosition(
      buildComponentCursorPersist(this.options.getSource?.() ?? null),
      sourceKey,
      {
        watermark,
        lastId,
        deadLetters: this.deadLetters.deadLetterState(),
      },
      this.beginCursorPersistAttempt(sourceKey, watermark, lastId)
    );
  }

  private dropCursorIdentity(): void {
    this.cursorSourceKey = null;
    this.pendingCursorPersist = null;
    this.cursorAttemptSeq += 1;
  }

  private async hydrateCursorFor(
    sourceKey: string,
    source: AgentSessionSyncSource | null
  ): Promise<CursorHydration> {
    if (this.cursorSourceKey !== null && this.cursorSourceKey !== sourceKey) {
      this.watermark = null;
      this.lastId = null;
      this.hydratedSourceKey = null;
      this.deadLetters.clear();

      this.environmentalDefer.reset();

      this.giveUpStamp.clearIdentity();
      this.staleDurableCursor = false;
      this.dropCursorIdentity();
    }

    if (!source) {
      return CursorHydration.SourceUnavailable;
    }

    let persisted: PersistedSyncState | null = null;
    if (source.loadSyncState) {
      try {
        persisted = await source.loadSyncState(sourceKey);
      } catch (error) {
        const shutdown = isDbHostShutdownError(error);
        this.diag.note(
          shutdown ? "info" : "warn",
          shutdown ? "cursor-hydrate-failed:shutdown" : "cursor-hydrate-failed",
          `durable cursor read failed: ${errorMessage(error)}`
        );
        reportLocalReadFailed(
          LocalReadFailedRead.ComponentCursorHydrate,
          error
        );
        return CursorHydration.ReadFailed;
      }
    }
    this.watermark = null;
    this.lastId = null;
    this.hydratedSourceKey = null;
    if (source.loadSyncState) {
      if (persisted?.observedTopUpdatedAt !== undefined) {
        this.watermark = persisted.observedTopUpdatedAt ?? null;
        this.lastId = persisted?.observedIdsAtTopUpdatedAt?.[0] ?? null;
      }

      this.giveUpStamp.adoptFirstRead(sourceKey, persisted, Date.now());

      seedTrackerFromPersistedDeadLetters({
        tracker: this.deadLetters,
        snapshot: persisted ?? {},
        nowMs: Date.now(),
        onRecordsDropped: (message) =>
          this.diag.note("warn", "dead-letter-records-dropped", message),
      });
    }
    this.hydratedSourceKey = sourceKey;

    this.dropCursorIdentity();
    this.cursorSourceKey = sourceKey;
    this.staleDurableCursor = false;
    return CursorHydration.Hydrated;
  }

  private applySendOutcome(input: ComponentSendOutcomeInput): void {
    const {
      sendResult,
      boundaryKey,
      lastRow,
      batchIds,
      tombstonedIds,
      componentCount,
      sourceKey,
      source,
    } = input;
    if (sendResult.outcome === ComponentSyncSendOutcome.LaneFailure) {
      this.deadLetters.clearBoundary(boundaryKey);

      const nowMs = Date.now();

      const defer = this.environmentalDefer.noteEnvironmentalFailure(
        nowMs,
        sendResult.retryAfterMs
      );
      const laneFailureReason = sendResult.reason ?? SyncReason.TransportError;

      this.giveUpStamp.noteEnvironmentalOutcome(defer, laneFailureReason);
      this.emitBatchHealth({ laneFailureReason });
      this.diag.note(
        "warn",
        "lane-failure",
        `component sync lane-wide failure for ${componentCount} component(s) (see components-sync-client log); pausing without advancing the cursor or charging the dead-letter budget; next attempt in ${Math.round((defer.nextAttemptAtMs - nowMs) / 1000)}s (lane-wide for ${Math.round(defer.elapsedMs / 1000)}s)`
      );
      return;
    }

    this.environmentalDefer.noteLaneAnswered();
    if (sendResult.outcome === ComponentSyncSendOutcome.BatchRejected) {
      const outcome = handleComponentSendFailure({
        tracker: this.deadLetters,
        boundaryKey,
        batchIds,
        tombstonedIds,
        componentCount,
        canAdvance: lastRow !== undefined,
        diag: this.diag,
      });
      const deadLettered = outcome === ComponentSendFailureOutcome.DeadLettered;
      this.emitBatchHealth({
        rejectedReason: sendResult.reason ?? SyncReason.ValidationFailed,
        deadLettered,
        deadLetteredCount: this.deadLetters.size,
      });
      if (deadLettered && lastRow) {
        this.applyCursorAdvance(sourceKey, lastRow, source);
      }
      return;
    }

    this.deadLetters.clearBoundary(boundaryKey);

    this.deadLetters.noteReattemptResult(batchIds, true, Date.now());
    this.emitBatchHealth({});
    this.diag.set("ok");

    if (lastRow) {
      this.applyCursorAdvance(sourceKey, lastRow, source);
    }

    gatewayLog.info(
      TAG,
      `synced ${componentCount} agent component(s) to cloud inventory`
    );
  }

  private emitBatchHealth(
    input: Parameters<typeof componentInventoryBatchEvent>[0]
  ): void {
    this.options.onComponentSyncBatchTelemetry?.(
      componentInventoryBatchEvent(input)
    );
  }

  private chargeLocalReadFailure(
    sourceKey: string,
    isCurrent: () => boolean
  ): void {
    if (!isCurrent()) {
      return;
    }
    this.cursorSourceKey = sourceKey;
    this.giveUpStamp.noteLocalReadFailed(Date.now(), isCurrent);
  }
}
