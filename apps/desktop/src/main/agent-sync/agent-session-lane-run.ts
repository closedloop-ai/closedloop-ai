import {
  LaneGiveUpSource,
  SyncLane,
  type SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { LaneGiveUpStampDefect } from "../../shared/lane-give-up.js";
import type {
  LaneEnvironmentalDeferGate,
  LaneEnvironmentalDeferState,
} from "../sync/lane-environmental-defer.js";
import {
  type LaneRunDefectName,
  type LaneRunRecordRead,
  laneGateGiveUpSource,
  laneGiveUpSourceFor,
  laneRunDefectNotes,
  laneRunResumesHold,
  type PersistedLaneRunRead,
  readLaneRunRecord,
} from "../sync/lane-run-policy.js";
import {
  type LaneRunPersistSource,
  LaneRunRecord,
  sourceLaneRunPersist,
} from "../sync/lane-run-record.js";
import {
  clearSyncLaneGiveUpAnnouncement,
  reportSyncLaneGaveUp,
  reportSyncLaneReArmed,
} from "../telemetry/sync-lane-give-up-telemetry.js";
import { buildLaneRunSourceKey } from "./sync-lane-run-key.js";

export type SessionLaneRunOptions = {
  readSourceKey: () => string | null;
  getSource: () => LaneRunPersistSource | null;
  onWriteFailed: (message: string) => void;
  onRunDefect: (name: LaneRunDefectName, message: string) => void;
};

type SessionLaneGiveUp = {
  atMs: number;
  reason: SyncReason | null;
  source: LaneGiveUpSource | null;
};

type UnadoptedLaneRun = {
  originMs: number | null;
  giveUp: SessionLaneGiveUp | null;
};

export class SessionLaneRun {
  private readonly options: SessionLaneRunOptions;

  private readonly durableRun: LaneRunRecord;

  private consultedSourceKey: string | null = null;

  private announcedSourceKey: string | null = null;

  private giveUp: SessionLaneGiveUp | null = null;

  private unadoptedRun: UnadoptedLaneRun | null = null;

  constructor(options: SessionLaneRunOptions) {
    this.options = options;
    this.durableRun = new LaneRunRecord({
      getPersist: () => sourceLaneRunPersist(() => this.options.getSource()),
      onWriteFailed: (message) => this.options.onWriteFailed(message),
      onWriteSucceeded: () => undefined,
      onPersistUnavailable: () => undefined,
    });
  }

  adopt(
    gate: LaneEnvironmentalDeferGate,
    persisted: PersistedLaneRunRead | null | undefined,
    nowMs: number
  ): void {
    const sourceKey = this.identity();
    if (sourceKey === null) {
      return;
    }
    this.noteIdentity(sourceKey);
    const read = readLaneRunRecord(
      persisted ?? {},
      SyncLane.SessionMetadata,
      nowMs
    );
    for (const note of laneRunDefectNotes(read, persisted)) {
      this.options.onRunDefect(note.name, note.message);
    }
    this.durableRun.adopt(sourceKey, {
      stalledSinceMs: read.origin.storedMs,
      gaveUpAtMs: read.giveUp.storedMs,
      reason: read.reason,
      source: read.source,
    });
    this.consultedSourceKey = sourceKey;
    const rowGiveUp =
      read.giveUp.atMs === null
        ? null
        : { atMs: read.giveUp.atMs, reason: read.reason, source: read.source };
    const resumedHoldAtMs = laneRunResumesHold(
      SyncLane.SessionMetadata,
      read.source
    )
      ? read.giveUp.atMs
      : null;
    if (
      gate.hydrateRun(
        { stalledSinceMs: read.origin.atMs, gaveUpAtMs: resumedHoldAtMs },
        nowMs
      )
    ) {
      this.unadoptedRun = null;
      this.giveUp = rowGiveUp;
      this.announceResumedGiveUp(gate, resumedHoldAtMs, nowMs);
    } else {
      this.unadoptedRun = { originMs: read.origin.atMs, giveUp: rowGiveUp };
    }
    this.repairFutureRun(gate, read);
  }

  noteEnvironmentalOutcome(
    gate: LaneEnvironmentalDeferGate,
    state: LaneEnvironmentalDeferState,
    reason: SyncReason
  ): void {
    if (state.givenUp && state.gaveUpAtMs !== null) {
      this.giveUp = {
        atMs: state.gaveUpAtMs,
        reason,
        source: laneGateGiveUpSource(SyncLane.SessionMetadata),
      };
      this.announceGiveUp(state.opened ? null : state.elapsedMs);
    }
    this.reconcile(gate.runOriginMs());
  }

  noteRowCeilingGiveUp(
    gate: LaneEnvironmentalDeferGate,
    gaveUpAtMs: number,
    reason: SyncReason
  ): void {
    if (this.giveUp !== null) {
      this.reconcile(gate.runOriginMs());
      return;
    }
    this.giveUp = {
      atMs: gaveUpAtMs,
      reason,
      source: laneGiveUpSourceFor(
        SyncLane.SessionMetadata,
        LaneGiveUpSource.RowCeiling
      ),
    };
    this.reconcile(gate.runOriginMs());
  }

  clear(): void {
    const sourceKey = this.identity();
    if (sourceKey === null) {
      return;
    }
    this.noteIdentity(sourceKey);
    this.giveUp = null;
    this.unadoptedRun = null;
    this.consultedSourceKey = sourceKey;
    this.durableRun.reconcile(sourceKey, {
      stalledSinceMs: null,
      gaveUpAtMs: null,
      reason: null,
      source: null,
    });
    reportSyncLaneReArmed({
      lane: SyncLane.SessionMetadata,
      trigger: null,
      gaveUpForMs: null,
    });
  }

  clearIdentity(): void {
    this.durableRun.clearIdentity();
    this.consultedSourceKey = null;
    this.giveUp = null;
    this.unadoptedRun = null;
  }

  private announceResumedGiveUp(
    gate: LaneEnvironmentalDeferGate,
    resumedHoldAtMs: number | null,
    nowMs: number
  ): void {
    this.announceGiveUp(
      resumedHoldAtMs === null ? null : gate.stallAgeMs(nowMs)
    );
  }

  private announceGiveUp(stalledForMs: number | null): void {
    if (this.giveUp === null) {
      return;
    }
    reportSyncLaneGaveUp({
      lane: SyncLane.SessionMetadata,
      reason: this.giveUp.reason,
      source: this.giveUp.source,
      stalledForMs,
      itemsOwed: null,
      deadLetteredCount: null,
    });
  }

  private repairFutureRun(
    gate: LaneEnvironmentalDeferGate,
    read: LaneRunRecordRead
  ): void {
    if (
      read.origin.defect === LaneGiveUpStampDefect.Future ||
      read.giveUp.defect === LaneGiveUpStampDefect.Future
    ) {
      this.reconcile(gate.runOriginMs());
    }
  }

  private reconcile(originMs: number | null): void {
    const sourceKey = this.identity();
    if (sourceKey === null) {
      return;
    }
    this.noteIdentity(sourceKey);
    if (sourceKey !== this.consultedSourceKey) {
      return;
    }
    const giveUp = this.giveUp ?? this.unadoptedRun?.giveUp ?? null;
    this.durableRun.reconcile(sourceKey, {
      stalledSinceMs: earlierRunOrigin(
        originMs,
        this.unadoptedRun?.originMs ?? null
      ),
      gaveUpAtMs: giveUp?.atMs ?? null,
      reason: giveUp?.reason ?? null,
      source: giveUp?.source ?? null,
    });
  }

  private identity(): string | null {
    const sourceKey = this.options.readSourceKey();
    return sourceKey ? buildLaneRunSourceKey(sourceKey) : null;
  }

  private noteIdentity(sourceKey: string): void {
    const previousSourceKey = this.announcedSourceKey;
    this.announcedSourceKey = sourceKey;
    if (previousSourceKey === null || previousSourceKey === sourceKey) {
      return;
    }
    clearSyncLaneGiveUpAnnouncement(SyncLane.SessionMetadata);
  }
}

function earlierRunOrigin(
  liveMs: number | null,
  rowMs: number | null
): number | null {
  if (liveMs === null) {
    return rowMs;
  }
  if (rowMs === null) {
    return liveMs;
  }
  return Math.min(liveMs, rowMs);
}
