import {
  CursorStallVerdict,
  classifyCursorStall,
  detectGatedBacklogStall,
  detectNoProgressStall,
  detectResumeBlockedStall,
  formatCursorStallLine,
  formatGatedBacklogStallLine,
  formatNoProgressStallLine,
  formatResumeBlockedStallLine,
  GATE_SHUT_STALL_SAMPLES,
  laneIsNotDelivering,
  laneResumeReadIsBlocked,
  NO_PROGRESS_STALL_SAMPLES,
  type SyncLaneBurndown,
  type SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  type SyncLaneId,
  SyncLaneStallKind,
  ZERO_WORK_EXEMPTION_RE_ARMS_TALLY,
  zeroWorkExemptionFor,
} from "../../shared/sync-burndown-contract.js";

const PERSISTENT_STALL_LOG_THROTTLE_MS = 60 * 60 * 1000;

export type SyncLaneStallReport = {
  lane: SyncLaneId;
  workCompletedSincePrevious: number;
  durableCursorAgeMs: number | null;
  deadLetteredCount: number;
  deadLetteredBasis?: SyncLaneDeadLetteredBasis;
  kind?: SyncLaneStallKind;
  itemsRemaining?: number | null;
  itemsRemainingIsLowerBound?: boolean;
  queueRowsClearedSincePrevious?: number | null;
};

export class LaneStallEpisodes {
  private readonly consecutiveSamples = new Map<SyncLaneId, number>();
  private readonly reportedLanes = new Set<SyncLaneId>();

  countSample(lane: SyncLaneId): number {
    const next = (this.consecutiveSamples.get(lane) ?? 0) + 1;
    this.consecutiveSamples.set(lane, next);
    return next;
  }

  rearmTally(lane: SyncLaneId): void {
    this.consecutiveSamples.delete(lane);
  }

  rearm(lane: SyncLaneId): void {
    this.consecutiveSamples.delete(lane);
    this.reportedLanes.delete(lane);
  }

  claimEpisode(lane: SyncLaneId): boolean {
    if (this.reportedLanes.has(lane)) {
      return false;
    }
    this.reportedLanes.add(lane);
    return true;
  }

  clear(): void {
    this.consecutiveSamples.clear();
    this.reportedLanes.clear();
  }
}

export function shouldLogThrottledStallSample(input: {
  consecutiveSamples: number;
  thresholdSamples: number;
  intervalMs: number;
  throttleMs: number;
}): boolean {
  if (input.consecutiveSamples === input.thresholdSamples) {
    return true;
  }
  const samplesPerThrottleWindow = Math.max(
    1,
    Math.round(input.throttleMs / input.intervalMs)
  );
  return (
    (input.consecutiveSamples - input.thresholdSamples) %
      samplesPerThrottleWindow ===
    0
  );
}

export type SyncLaneStallWatcherOptions = {
  warn: (message: string) => void;
  onLaneStall?: (report: SyncLaneStallReport) => void;
  isLaneDeliveryConsented: (lane: SyncLaneId) => boolean;
  intervalMs: () => number;
};

export class SyncLaneStallWatcher {
  private readonly options: SyncLaneStallWatcherOptions;
  private readonly cursorStallEpisodes = new LaneStallEpisodes();
  private readonly cursorStallBoundaryAtClaim = new Map<
    SyncLaneId,
    string | null
  >();
  private readonly noProgressEpisodes = new LaneStallEpisodes();
  private readonly gatedBacklogEpisodes = new LaneStallEpisodes();
  private readonly resumeBlockedEpisodes = new LaneStallEpisodes();

  constructor(options: SyncLaneStallWatcherOptions) {
    this.options = options;
  }

  observe(input: {
    previous: SyncLaneBurndown | null;
    current: SyncLaneBurndown;
  }): void {
    this.maybeWarnCursorStall(input.previous, input.current);
    this.maybeWarnNoProgress(input.previous, input.current);
    this.maybeWarnGatedBacklog(input.previous, input.current);
    this.maybeWarnResumeBlocked(input.current);
  }

  clear(): void {
    this.cursorStallEpisodes.clear();
    this.cursorStallBoundaryAtClaim.clear();
    this.noProgressEpisodes.clear();
    this.gatedBacklogEpisodes.clear();
    this.resumeBlockedEpisodes.clear();
  }

  private maybeWarnCursorStall(
    previous: SyncLaneBurndown | null,
    lane: SyncLaneBurndown
  ): void {
    const verdict = classifyCursorStall({ previous, current: lane });
    if (
      verdict === CursorStallVerdict.SteadyDrain &&
      this.pagedCursorBoundaryStillOwed(lane)
    ) {
      this.cursorStallEpisodes.rearmTally(lane.lane);
      return;
    }
    if (verdict !== CursorStallVerdict.Stalled) {
      this.cursorStallEpisodes.rearm(lane.lane);
      this.cursorStallBoundaryAtClaim.delete(lane.lane);
      return;
    }
    this.options.warn(formatCursorStallLine(lane));
    if (!this.cursorStallEpisodes.claimEpisode(lane.lane)) {
      return;
    }
    this.cursorStallBoundaryAtClaim.set(
      lane.lane,
      lane.cursorBoundaryValue ?? null
    );
    this.report(lane, SyncLaneStallKind.CursorFrozen, {
      workCompletedSincePrevious: lane.workCompletedSincePrevious ?? 0,
    });
  }

  private maybeWarnNoProgress(
    previous: SyncLaneBurndown | null,
    lane: SyncLaneBurndown
  ): void {
    const isZeroWorkSample =
      lane.state === SyncLaneDrainState.Draining &&
      (lane.workCompletedSincePrevious ?? 0) <= 0;
    if (!isZeroWorkSample) {
      this.noProgressEpisodes.rearm(lane.lane);
      return;
    }
    const exemption = zeroWorkExemptionFor(previous, lane);
    if (ZERO_WORK_EXEMPTION_RE_ARMS_TALLY[exemption]) {
      this.noProgressEpisodes.rearmTally(lane.lane);
      return;
    }
    const consecutiveZeroWorkSamples = this.noProgressEpisodes.countSample(
      lane.lane
    );
    if (
      !detectNoProgressStall({
        previous,
        current: lane,
        consecutiveZeroWorkSamples,
      })
    ) {
      return;
    }
    this.options.warn(formatNoProgressStallLine(lane));
    if (!this.noProgressEpisodes.claimEpisode(lane.lane)) {
      return;
    }
    this.report(lane, SyncLaneStallKind.NoProgress);
  }

  private maybeWarnGatedBacklog(
    previous: SyncLaneBurndown | null,
    lane: SyncLaneBurndown
  ): void {
    const deliveryConsented = this.options.isLaneDeliveryConsented(lane.lane);
    if (!(deliveryConsented && laneIsNotDelivering(lane.state))) {
      this.gatedBacklogEpisodes.rearm(lane.lane);
      return;
    }
    if (lane.itemsRemaining === null) {
      this.gatedBacklogEpisodes.rearmTally(lane.lane);
      return;
    }
    if (lane.itemsRemaining <= 0) {
      this.gatedBacklogEpisodes.rearm(lane.lane);
      return;
    }
    const consecutiveGatedSamples = this.gatedBacklogEpisodes.countSample(
      lane.lane
    );
    if (
      !detectGatedBacklogStall({
        previous,
        current: lane,
        deliveryConsented,
        consecutiveGatedSamples,
      })
    ) {
      return;
    }
    this.warnThrottled(
      consecutiveGatedSamples,
      GATE_SHUT_STALL_SAMPLES,
      formatGatedBacklogStallLine(lane)
    );
    if (!this.gatedBacklogEpisodes.claimEpisode(lane.lane)) {
      return;
    }
    this.report(lane, SyncLaneStallKind.GateShutWithBacklog);
  }

  private maybeWarnResumeBlocked(lane: SyncLaneBurndown): void {
    if (!laneResumeReadIsBlocked(lane)) {
      this.resumeBlockedEpisodes.rearm(lane.lane);
      return;
    }
    const consecutiveResumeBlockedSamples =
      this.resumeBlockedEpisodes.countSample(lane.lane);
    if (
      !detectResumeBlockedStall({
        current: lane,
        consecutiveResumeBlockedSamples,
      })
    ) {
      return;
    }
    this.warnThrottled(
      consecutiveResumeBlockedSamples,
      NO_PROGRESS_STALL_SAMPLES,
      formatResumeBlockedStallLine(lane)
    );
    if (!this.resumeBlockedEpisodes.claimEpisode(lane.lane)) {
      return;
    }
    this.report(lane, SyncLaneStallKind.ResumeReadFailed);
  }

  private warnThrottled(
    consecutiveSamples: number,
    thresholdSamples: number,
    message: string
  ): void {
    if (
      shouldLogThrottledStallSample({
        consecutiveSamples,
        thresholdSamples,
        intervalMs: this.options.intervalMs(),
        throttleMs: PERSISTENT_STALL_LOG_THROTTLE_MS,
      })
    ) {
      this.options.warn(message);
    }
  }

  private report(
    lane: SyncLaneBurndown,
    kind: SyncLaneStallKind,
    overrides: { workCompletedSincePrevious?: number } = {}
  ): void {
    this.options.onLaneStall?.({
      lane: lane.lane,
      workCompletedSincePrevious: overrides.workCompletedSincePrevious ?? 0,
      durableCursorAgeMs: lane.durableCursorAgeMs,
      deadLetteredCount: lane.deadLetteredCount,
      deadLetteredBasis: lane.deadLetteredBasis,
      kind,
      itemsRemaining: lane.itemsRemaining,
      itemsRemainingIsLowerBound: lane.itemsRemainingIsLowerBound,
      queueRowsClearedSincePrevious: lane.queueRowsClearedSincePrevious ?? null,
    });
  }

  private pagedCursorBoundaryStillOwed(lane: SyncLaneBurndown): boolean {
    const paged = this.cursorStallBoundaryAtClaim.get(lane.lane);
    const current = lane.cursorBoundaryValue;
    return (
      typeof paged === "string" &&
      typeof current === "string" &&
      current <= paged
    );
  }
}
