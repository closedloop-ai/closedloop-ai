import type {
  LaneGiveUpSource,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import type { PersistedLaneRun } from "../agent-sync/sync-cursor-state-source.js";

export type LaneRunState = {
  stalledSinceMs: number | null;
  gaveUpAtMs: number | null;
  reason: SyncReason | null;
  source: LaneGiveUpSource | null;
};

export type LaneRunPersist = (
  sourceKey: string,
  run: PersistedLaneRun
) => void | Promise<void>;

export type LaneRunRecordOptions = {
  getPersist: () => LaneRunPersist | undefined;
  onWriteFailed: (message: string) => void;
  onWriteSucceeded: () => void;
  onPersistUnavailable: () => void;
};

export class LaneRunRecord {
  private readonly options: LaneRunRecordOptions;

  private consultedSourceKey: string | null = null;

  private believed: LaneRunState | null = null;

  private issuedSeq = 0;

  private inFlight: Promise<void> | null = null;

  constructor(options: LaneRunRecordOptions) {
    this.options = options;
  }

  adopt(sourceKey: string, run: LaneRunState): void {
    this.consultedSourceKey = sourceKey;
    this.believed = run;
  }

  clearIdentity(): void {
    this.consultedSourceKey = null;
    this.believed = null;
  }

  reconcile(sourceKey: string, run: LaneRunState): void {
    if (
      this.consultedSourceKey === sourceKey &&
      this.believed !== null &&
      sameLaneRun(this.believed, run)
    ) {
      return;
    }
    if (!this.options.getPersist()) {
      this.options.onPersistUnavailable();
      return;
    }
    this.consultedSourceKey = sourceKey;
    this.believed = run;
    this.issuedSeq += 1;
    this.dispatch(sourceKey, toPersistedLaneRun(run), this.issuedSeq);
  }

  anchorGiveUp(sourceKey: string, gaveUpAtMs: number): void {
    const held = this.consultedSourceKey === sourceKey ? this.believed : null;
    this.reconcile(sourceKey, {
      stalledSinceMs: held?.stalledSinceMs ?? null,
      gaveUpAtMs: held?.gaveUpAtMs ?? gaveUpAtMs,
      reason: held?.reason ?? null,
      source: held?.source ?? null,
    });
  }

  private dispatch(
    sourceKey: string,
    record: PersistedLaneRun,
    seq: number
  ): void {
    const attempt = () => this.attempt(sourceKey, record, seq, 0);
    this.inFlight = (
      this.inFlight ? this.inFlight.then(attempt) : attempt()
    ).catch(() => undefined);
  }

  private async attempt(
    sourceKey: string,
    record: PersistedLaneRun,
    seq: number,
    attemptsMade: number
  ): Promise<void> {
    const persist = this.options.getPersist();
    if (!persist) {
      this.forgetBelief(sourceKey, seq);
      this.options.onPersistUnavailable();
      return;
    }
    const failure = await laneRunPersistFailure(persist, sourceKey, record);
    if (failure === null) {
      this.options.onWriteSucceeded();
      return;
    }
    if (seq !== this.issuedSeq) {
      return;
    }
    if (attemptsMade === 0) {
      await this.attempt(sourceKey, record, seq, 1);
      return;
    }
    this.noteWriteFailed(sourceKey, failure, seq);
  }

  private noteWriteFailed(
    sourceKey: string,
    message: string,
    seq: number
  ): void {
    this.forgetBelief(sourceKey, seq);
    this.options.onWriteFailed(message);
  }

  private forgetBelief(sourceKey: string, seq: number): void {
    if (this.consultedSourceKey === sourceKey && seq === this.issuedSeq) {
      this.believed = null;
    }
  }
}

export type LaneRunPersistSource = {
  recordLaneRun?: (
    sourceKey: string,
    run: PersistedLaneRun
  ) => void | Promise<void>;
  recordLaneGiveUp?: (
    sourceKey: string,
    gaveUpAt: string | null
  ) => void | Promise<void>;
};

export function laneGiveUpStampOnly(gaveUpAtMs: number | null): LaneRunState {
  return {
    stalledSinceMs: null,
    gaveUpAtMs,
    reason: null,
    source: null,
  };
}

export function sourceLaneRunPersist(
  getSource: () => LaneRunPersistSource | null
): LaneRunPersist | undefined {
  const source = getSource();
  if (!source?.recordLaneRun) {
    return undefined;
  }
  return (key, run) => source.recordLaneRun?.(key, run);
}

export function sourceLaneGiveUpStampPersist(
  getSource: () => LaneRunPersistSource | null
): LaneRunPersist | undefined {
  const source = getSource();
  if (!source?.recordLaneGiveUp) {
    return undefined;
  }
  return (key, run) => source.recordLaneGiveUp?.(key, run.laneGaveUpAt);
}

function sameLaneRun(left: LaneRunState, right: LaneRunState): boolean {
  return (
    left.stalledSinceMs === right.stalledSinceMs &&
    left.gaveUpAtMs === right.gaveUpAtMs &&
    left.reason === right.reason &&
    left.source === right.source
  );
}

function toPersistedLaneRun(run: LaneRunState): PersistedLaneRun {
  return {
    laneStalledSince: isoInstantOrNull(run.stalledSinceMs),
    laneGaveUpAt: isoInstantOrNull(run.gaveUpAtMs),
    laneGaveUpReason: run.reason,
    laneGaveUpSource: run.source,
  };
}

function isoInstantOrNull(atMs: number | null): string | null {
  return atMs === null || !Number.isFinite(atMs)
    ? null
    : new Date(atMs).toISOString();
}

async function laneRunPersistFailure(
  persist: LaneRunPersist,
  sourceKey: string,
  record: PersistedLaneRun
): Promise<string | null> {
  try {
    await persist(sourceKey, record);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
