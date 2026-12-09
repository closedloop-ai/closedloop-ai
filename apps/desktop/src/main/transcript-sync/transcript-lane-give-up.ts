import {
  LaneGiveUpStampDefect,
  type LaneGiveUpStampRead,
  laneGiveUpState,
  readLaneGiveUpStamp,
} from "../../shared/lane-give-up.js";
import type { TranscriptLaneRecoveryStore } from "../database/transcript-lane-recovery-delegates.js";
import { LaneEnvironmentalDeferGate } from "../sync/lane-environmental-defer.js";
import {
  LaneRunRecord,
  laneGiveUpStampOnly,
  sourceLaneGiveUpStampPersist,
} from "../sync/lane-run-record.js";
import { TranscriptSyncClientError } from "../transcript/desktop-transcripts-client.js";

export const TRANSCRIPT_ARCHIVE_SYNC_SOURCE_KIND =
  "transcript_archive" as const;

export type TranscriptLaneGiveUpDeps = {
  getStore: () => TranscriptLaneRecoveryStore | null;
  log: (message: string) => void;
};

export type TranscriptLaneFailure = {
  error: unknown;
  laneWide: boolean;
  stalledSince: string;
  now: string;
  computeTargetId: string | null;
};

export class TranscriptLaneGiveUp {
  private readonly deps: TranscriptLaneGiveUpDeps;

  private readonly gate = new LaneEnvironmentalDeferGate();

  private readonly stamp: LaneRunRecord;

  private hydratedSourceKey: string | null = null;

  private pendingHydration: {
    sourceKey: string;
    done: Promise<boolean>;
  } | null = null;

  private revivalOwed = false;

  private recoverySignalPending = false;

  private reArmedStampMs: number | null = null;

  private hydrateFailing = false;

  private revivalFailing = false;

  constructor(deps: TranscriptLaneGiveUpDeps) {
    this.deps = deps;
    this.stamp = new LaneRunRecord({
      getPersist: () =>
        sourceLaneGiveUpStampPersist(() => this.deps.getStore()),
      onWriteFailed: (message) =>
        this.deps.log(
          `transcript lane give-up write failed: ${message}; this process still holds the lane, and a relaunch before the next write re-derives the give-up from the rows' own clocks`
        ),
      onWriteSucceeded: () => undefined,
      onPersistUnavailable: () =>
        this.deps.log(
          "transcript lane give-up write skipped: no store is available; the give-up is in-memory until the next write"
        ),
    });
  }

  async holdDrain(
    store: TranscriptLaneRecoveryStore,
    computeTargetId: string | null,
    now: string
  ): Promise<boolean> {
    if (computeTargetId === null) {
      return false;
    }
    const nowMs = Date.parse(now);
    const sourceKey = buildTranscriptSyncSourceKey(computeTargetId);
    if (!(await this.hydrate(store, sourceKey, nowMs))) {
      return false;
    }
    if (this.recoverySignalPending) {
      this.recoverySignalPending = false;
      this.gate.noteRecoverySignal();
    }
    if (this.gate.isGivenUp(nowMs)) {
      return true;
    }
    this.noteReArm(nowMs);
    await this.reviveIfOwed(store, now, computeTargetId);
    return false;
  }

  noteFailure(failure: TranscriptLaneFailure): void {
    const sourceKey = this.ownedSourceKey(failure.computeTargetId);
    if (sourceKey === null) {
      return;
    }
    if (failure.laneWide) {
      this.noteLaneWideFailure(
        sourceKey,
        Date.parse(failure.stalledSince),
        Date.parse(failure.now)
      );
      return;
    }
    if (
      failure.error instanceof TranscriptSyncClientError &&
      failure.error.status !== undefined
    ) {
      this.noteAnswered(sourceKey);
    }
  }

  noteLaneAnswered(computeTargetId: string | null): void {
    const sourceKey = this.ownedSourceKey(computeTargetId);
    if (sourceKey !== null) {
      this.noteAnswered(sourceKey);
    }
  }

  noteLaneRecoverySignal(): void {
    this.recoverySignalPending = true;
    this.revivalOwed = true;
  }

  private hydrate(
    store: TranscriptLaneRecoveryStore,
    sourceKey: string,
    nowMs: number
  ): Promise<boolean> {
    if (this.hydratedSourceKey === sourceKey) {
      return Promise.resolve(true);
    }
    if (this.pendingHydration?.sourceKey !== sourceKey) {
      this.pendingHydration = {
        sourceKey,
        done: this.readStamp(store, sourceKey, nowMs),
      };
    }
    return this.pendingHydration.done;
  }

  private async readStamp(
    store: TranscriptLaneRecoveryStore,
    sourceKey: string,
    nowMs: number
  ): Promise<boolean> {
    this.gate.reset();
    this.stamp.clearIdentity();
    this.hydratedSourceKey = null;
    this.reArmedStampMs = null;
    let laneGaveUpAt: string | null;
    try {
      laneGaveUpAt = await store.loadLaneGiveUp(sourceKey);
    } catch (error) {
      this.pendingHydration = null;
      if (!this.hydrateFailing) {
        this.hydrateFailing = true;
        this.deps.log(
          `transcript lane give-up read failed: ${errorMessage(error)}; the drain proceeds without it and re-reads next pass`
        );
      }
      return false;
    }
    this.pendingHydration = null;
    this.hydrateFailing = false;
    const read = readLaneGiveUpStamp(laneGaveUpAt ?? undefined, nowMs);
    this.noteStampDefect(read, laneGaveUpAt);
    this.stamp.adopt(sourceKey, laneGiveUpStampOnly(read.storedMs));
    this.gate.hydrateGiveUp(read.gaveUpAtMs, nowMs);
    this.hydratedSourceKey = sourceKey;
    const gaveUpAtMs = this.gate.giveUpStampMs();
    if (read.defect === LaneGiveUpStampDefect.Future) {
      this.stamp.reconcile(sourceKey, laneGiveUpStampOnly(gaveUpAtMs));
    }
    if (gaveUpAtMs === null) {
      this.revivalOwed = true;
    } else {
      this.deps.log(
        `transcript lane resumed a give-up recorded at ${isoInstant(gaveUpAtMs)}; the drain holds until a recovery door opens`
      );
    }
    return true;
  }

  private noteStampDefect(
    read: LaneGiveUpStampRead,
    laneGaveUpAt: string | null
  ): void {
    if (read.defect === LaneGiveUpStampDefect.Unreadable) {
      this.deps.log(
        `transcript lane give-up stamp was unreadable (${laneGaveUpAt}); the lane resumes attempting and re-stamps if the outage is still on`
      );
    }
    if (read.defect === LaneGiveUpStampDefect.Future) {
      this.deps.log(
        `transcript lane give-up stamp was ahead of the clock (${laneGaveUpAt}); normalized to now and rewritten so the re-arm window measures from a real instant`
      );
    }
  }

  private noteReArm(nowMs: number): void {
    const gaveUpAtMs = this.gate.giveUpStampMs();
    if (gaveUpAtMs === null || this.reArmedStampMs === gaveUpAtMs) {
      return;
    }
    this.reArmedStampMs = gaveUpAtMs;
    this.revivalOwed = true;
    this.deps.log(
      `transcript lane re-armed by ${this.gate.reArmTrigger(nowMs) ?? "a recovery door"}: one attempt, after reviving the rows paused on environment_unavailable`
    );
  }

  private async reviveIfOwed(
    store: TranscriptLaneRecoveryStore,
    now: string,
    computeTargetId: string
  ): Promise<void> {
    if (!this.revivalOwed) {
      return;
    }
    this.revivalOwed = false;
    try {
      const revived = await store.reviveEnvironmentUnavailableDeadLetters(
        now,
        computeTargetId
      );
      this.revivalFailing = false;
      if (revived > 0) {
        this.deps.log(
          `transcript lane revived ${revived} row(s) paused on environment_unavailable`
        );
      }
    } catch (error) {
      this.revivalOwed = true;
      if (!this.revivalFailing) {
        this.revivalFailing = true;
        this.deps.log(
          `transcript lane revival failed: ${errorMessage(error)}; retrying next pass`
        );
      }
    }
  }

  private noteLaneWideFailure(
    sourceKey: string,
    stalledSinceMs: number,
    nowMs: number
  ): void {
    const recordedMs = this.gate.giveUpStampMs();
    if (recordedMs !== null) {
      this.gate.noteEnvironmentalFailure(nowMs);
      const restampedMs = this.gate.giveUpStampMs();
      if (restampedMs !== recordedMs) {
        this.stamp.reconcile(sourceKey, laneGiveUpStampOnly(restampedMs));
        this.deps.log(
          `transcript lane gave up again at ${isoInstant(nowMs)}: the attempt a re-arm bought failed lane-wide`
        );
      }
      return;
    }
    if (!laneGiveUpState({ stalledSinceMs, gaveUpAtMs: null, nowMs }).givenUp) {
      return;
    }
    this.gate.hydrateGiveUp(nowMs, nowMs);
    this.stamp.anchorGiveUp(sourceKey, nowMs);
    this.deps.log(
      `transcript lane GAVE UP at ${isoInstant(nowMs)}: a row's lane-wide run crossed the 24h ceiling; the drain holds until a recovery door opens`
    );
  }

  private noteAnswered(sourceKey: string): void {
    const heldGiveUp = this.gate.giveUpStampMs() !== null;
    this.gate.noteLaneAnswered();
    this.stamp.reconcile(sourceKey, laneGiveUpStampOnly(null));
    if (!heldGiveUp) {
      return;
    }
    this.reArmedStampMs = null;
    this.revivalOwed = true;
    this.deps.log(
      "transcript lane answered: give-up cleared; rows paused on environment_unavailable are revived before the next pass"
    );
  }

  private ownedSourceKey(computeTargetId: string | null): string | null {
    if (computeTargetId === null || this.hydratedSourceKey === null) {
      return null;
    }
    const sourceKey = buildTranscriptSyncSourceKey(computeTargetId);
    return sourceKey === this.hydratedSourceKey ? sourceKey : null;
  }
}

export function buildTranscriptSyncSourceKey(computeTargetId: string): string {
  return `${TRANSCRIPT_ARCHIVE_SYNC_SOURCE_KIND}:${computeTargetId}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isoInstant(ms: number): string {
  return new Date(ms).toISOString();
}
