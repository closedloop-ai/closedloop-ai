import {
  type LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { LaneGiveUpStampDefect } from "../../shared/lane-give-up.js";
import type { createTransitionLogger } from "../diagnostics/component-sync-diagnostics.js";
import type {
  LaneEnvironmentalDeferGate,
  LaneEnvironmentalDeferState,
} from "../sync/lane-environmental-defer.js";
import {
  laneGateGiveUpSource,
  laneRunDefectNotes,
  laneRunResumesHold,
  type PersistedLaneRunRead,
  readLaneRunRecord,
} from "../sync/lane-run-policy.js";
import {
  LaneRunRecord,
  sourceLaneRunPersist,
} from "../sync/lane-run-record.js";
import {
  clearSyncLaneGiveUpAnnouncement,
  reportSyncLaneGaveUp,
  reportSyncLaneReArmed,
} from "../telemetry/sync-lane-give-up-telemetry.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";

export type ComponentLaneGiveUpOptions = {
  gate: LaneEnvironmentalDeferGate;
  getSource: () => AgentSessionSyncSource | null;
  diag: ReturnType<typeof createTransitionLogger>;
};

type HeldComponentGiveUp = {
  reason: SyncReason | null;
  source: LaneGiveUpSource | null;
};

export class ComponentLaneGiveUp {
  private readonly options: ComponentLaneGiveUpOptions;

  private readonly durableRun: LaneRunRecord;

  private giveUpReason: SyncReason | null = null;

  private heldGiveUp: HeldComponentGiveUp | null = null;

  constructor(options: ComponentLaneGiveUpOptions) {
    this.options = options;
    this.durableRun = new LaneRunRecord({
      getPersist: () => sourceLaneRunPersist(() => this.options.getSource()),
      onWriteFailed: (message) =>
        this.options.diag.note(
          "warn",
          "give-up-persist-failed",
          `durable lane run write failed: ${message}; this process still terminates the lane, but a relaunch before the next write restarts its 24h run`
        ),
      onWriteSucceeded: () => this.options.diag.set("ok"),
      onPersistUnavailable: () =>
        this.options.diag.note(
          "warn",
          "give-up-persist-unavailable",
          "no durable lane run write available; the 24h ceiling is in-memory only and a relaunch restarts it"
        ),
    });
  }

  adoptPersisted(
    sourceKey: string,
    persisted: PersistedLaneRunRead | null | undefined,
    nowMs: number
  ): void {
    const read = readLaneRunRecord(
      persisted ?? {},
      SyncLane.ComponentInventory,
      nowMs
    );
    for (const note of laneRunDefectNotes(read, persisted)) {
      this.options.diag.note("warn", note.name, note.message);
    }
    this.durableRun.adopt(sourceKey, {
      stalledSinceMs: read.origin.storedMs,
      gaveUpAtMs: read.giveUp.storedMs,
      reason: read.reason,
      source: read.source,
    });
    const resumedGiveUpAtMs = laneRunResumesHold(
      SyncLane.ComponentInventory,
      read.source
    )
      ? read.giveUp.atMs
      : null;
    const adopted = this.options.gate.hydrateRun(
      { stalledSinceMs: read.origin.atMs, gaveUpAtMs: resumedGiveUpAtMs },
      nowMs
    );
    if (adopted) {
      this.takeResumedGiveUp(resumedGiveUpAtMs, read.reason, read.source);
    }
    if (
      read.origin.defect === LaneGiveUpStampDefect.Future ||
      read.giveUp.defect === LaneGiveUpStampDefect.Future
    ) {
      this.reconcile(sourceKey);
    }
  }

  private takeResumedGiveUp(
    resumedGiveUpAtMs: number | null,
    reason: SyncReason | null,
    source: LaneGiveUpSource | null
  ): void {
    this.giveUpReason = resumedGiveUpAtMs === null ? null : reason;
    if (this.options.gate.giveUpStampMs() !== null) {
      this.heldGiveUp = { reason, source };
    }
  }

  reconcile(sourceKey: string): void {
    const gaveUpAtMs = this.options.gate.giveUpStampMs();
    this.durableRun.reconcile(sourceKey, {
      stalledSinceMs: this.options.gate.runOriginMs(),
      gaveUpAtMs,
      reason: gaveUpAtMs === null ? null : this.giveUpReason,
      source:
        gaveUpAtMs === null
          ? null
          : laneGateGiveUpSource(SyncLane.ComponentInventory),
    });
  }

  clearIdentity(): void {
    this.durableRun.clearIdentity();
    this.heldGiveUp = null;
    this.giveUpReason = null;
    clearSyncLaneGiveUpAnnouncement(SyncLane.ComponentInventory);
  }

  holdTick(nowMs: number): boolean {
    if (this.options.gate.isGivenUp(nowMs)) {
      this.announceGiveUp(this.options.gate.stallAgeMs(nowMs));
      return true;
    }
    if (this.options.gate.giveUpStampMs() === null) {
      this.heldGiveUp = null;
      this.giveUpReason = null;
    }
    return false;
  }

  noteSendAttempt(nowMs: number): void {
    const gaveUpAtMs = this.options.gate.giveUpStampMs();
    if (gaveUpAtMs === null) {
      return;
    }
    this.announceGiveUp(this.options.gate.stallAgeMs(nowMs));
    this.heldGiveUp = null;
    reportSyncLaneReArmed({
      lane: SyncLane.ComponentInventory,
      trigger: this.options.gate.reArmTrigger(nowMs),
      gaveUpForMs: Math.max(0, nowMs - gaveUpAtMs),
    });
  }

  private announceGiveUp(stalledForMs: number | null): void {
    if (this.heldGiveUp === null) {
      return;
    }
    reportSyncLaneGaveUp({
      lane: SyncLane.ComponentInventory,
      reason: this.heldGiveUp.reason,
      source: this.heldGiveUp.source,
      stalledForMs,
      itemsOwed: null,
      deadLetteredCount: null,
    });
  }

  noteEnvironmentalOutcome(
    state: LaneEnvironmentalDeferState,
    reason: SyncReason
  ): void {
    if (!state.givenUp) {
      return;
    }
    this.heldGiveUp = {
      reason,
      source: laneGateGiveUpSource(SyncLane.ComponentInventory),
    };
    this.giveUpReason = reason;
    this.announceGiveUp(state.opened ? null : state.elapsedMs);
  }

  noteLocalReadFailed(nowMs: number, isCurrent: () => boolean): void {
    if (!isCurrent()) {
      return;
    }
    this.noteEnvironmentalOutcome(
      this.options.gate.noteEnvironmentalFailure(nowMs),
      SyncReason.LocalReadFailed
    );
  }

  adoptFirstRead(
    sourceKey: string,
    persisted: PersistedLaneRunRead | null | undefined,
    nowMs: number
  ): void {
    const gate = this.options.gate;
    const unreadRunOrigin =
      gate.giveUpStampMs() === null ? gate.runOriginMs() : null;
    if (unreadRunOrigin !== null) {
      gate.reset();
    }
    this.adoptPersisted(sourceKey, persisted, nowMs);
    if (unreadRunOrigin !== null) {
      gate.hydrateRun(
        { stalledSinceMs: unreadRunOrigin, gaveUpAtMs: null },
        nowMs
      );
    }
  }
}
