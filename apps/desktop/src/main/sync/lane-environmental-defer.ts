import {
  type LaneGiveUpState,
  type LaneReArmTrigger,
  laneGiveUpState,
  laneReArmed,
} from "../../shared/lane-give-up.js";
import {
  DEFAULT_LANE_STALL_SCHEDULE,
  type LaneStallSchedule,
  laneStallDelayMs,
  laneStallWindow,
} from "../../shared/lane-stall-clock.js";

export type LaneEnvironmentalDeferState = {
  stalledSinceMs: number;
  elapsedMs: number;
  nextAttemptAtMs: number;
  opened: boolean;
  givenUp: boolean;
  gaveUpAtMs: number | null;
};

export class LaneEnvironmentalDeferGate {
  private stalledSinceMs: number | null = null;

  private nextAttemptAtMs = 0;

  private gaveUpAtMs: number | null = null;

  private giveUpCount = 0;

  private eventReArmed = false;

  private readonly schedule: LaneStallSchedule;

  constructor(schedule: LaneStallSchedule = DEFAULT_LANE_STALL_SCHEDULE) {
    this.schedule = schedule;
  }

  noteEnvironmentalFailure(
    nowMs: number,
    retryAfterMs?: number
  ): LaneEnvironmentalDeferState {
    const window = laneStallWindow({
      stalledSinceMs: this.stalledSinceMs,
      nowMs,
      schedule: this.schedule,
    });
    this.stalledSinceMs = window.startedAtMs;
    this.nextAttemptAtMs =
      nowMs +
      laneStallDelayMs({
        stalledSinceMs: window.startedAtMs,
        nowMs,
        retryAfterMs,
        schedule: this.schedule,
      });
    const giveUp = this.foldGiveUp(nowMs);
    return {
      stalledSinceMs: window.startedAtMs,
      elapsedMs: window.elapsedMs,
      nextAttemptAtMs: this.nextAttemptAtMs,
      opened: window.opened,
      givenUp: giveUp.givenUp,
      gaveUpAtMs: giveUp.gaveUpAtMs,
    };
  }

  private foldGiveUp(nowMs: number): LaneGiveUpState {
    if (this.gaveUpAtMs !== null) {
      if (this.eventReArmed || this.windowReArmed(nowMs)) {
        this.gaveUpAtMs = nowMs;
        this.giveUpCount += 1;
        this.eventReArmed = false;
      }
      return { givenUp: true, gaveUpAtMs: this.gaveUpAtMs, elapsedMs: 0 };
    }
    const state = laneGiveUpState({
      stalledSinceMs: this.stalledSinceMs,
      gaveUpAtMs: null,
      nowMs,
      schedule: this.schedule,
    });
    if (state.givenUp) {
      this.gaveUpAtMs = state.gaveUpAtMs;
      this.giveUpCount = 1;
      this.eventReArmed = false;
    }
    return state;
  }

  private windowReArmed(nowMs: number): boolean {
    return (
      laneReArmed({
        gaveUpAtMs: this.gaveUpAtMs,
        giveUpCount: this.giveUpCount,
        nowMs,
        eventFired: false,
        schedule: this.schedule,
      }) !== null
    );
  }

  noteLaneAnswered(): void {
    this.stalledSinceMs = null;
    this.nextAttemptAtMs = 0;
    this.gaveUpAtMs = null;
    this.giveUpCount = 0;
    this.eventReArmed = false;
  }

  hydrateGiveUp(gaveUpAtMs: number | null, nowMs: number): void {
    if (gaveUpAtMs === null || !Number.isFinite(gaveUpAtMs)) {
      return;
    }
    this.gaveUpAtMs = Math.min(gaveUpAtMs, nowMs);
    this.giveUpCount = 1;
    this.eventReArmed = false;
  }

  hydrateRun(
    run: { stalledSinceMs: number | null; gaveUpAtMs: number | null },
    nowMs: number
  ): boolean {
    if (this.stalledSinceMs !== null || this.gaveUpAtMs !== null) {
      return false;
    }
    if (run.stalledSinceMs !== null && Number.isFinite(run.stalledSinceMs)) {
      this.stalledSinceMs = Math.min(run.stalledSinceMs, nowMs);
    }
    this.hydrateGiveUp(run.gaveUpAtMs, nowMs);
    return true;
  }

  /**
   * ISS-9418: a precondition this lane was blocked on changed — org-policy
   * transition, sign-in / identity change, compute-target change. Buy exactly
   * ONE attempt.
   *
   * A no-op when the lane never gave up: there is nothing to re-arm, and
   * answering here would let an ordinary event clear a healthy lane's backoff
   * and turn every sign-in into a licence to ignore the ladder.
   *
   * Also clears the pacing deadline, because the point of an event re-arm is
   * that the attempt happens NOW rather than at the end of a window that was
   * measuring a condition which has since changed.
   */
  noteRecoverySignal(): boolean {
    if (this.gaveUpAtMs === null) {
      return false;
    }
    this.eventReArmed = true;
    this.nextAttemptAtMs = 0;
    return true;
  }

  clearPacing(): void {
    this.nextAttemptAtMs = 0;
  }

  isGivenUp(nowMs: number): boolean {
    if (this.gaveUpAtMs === null) {
      return false;
    }
    if (this.eventReArmed) {
      return false;
    }
    return !this.windowReArmed(nowMs);
  }

  giveUpStampMs(): number | null {
    return this.gaveUpAtMs;
  }

  runOriginMs(): number | null {
    return this.stalledSinceMs;
  }

  reArmTrigger(nowMs: number): LaneReArmTrigger | null {
    return laneReArmed({
      gaveUpAtMs: this.gaveUpAtMs,
      giveUpCount: this.giveUpCount,
      nowMs,
      eventFired: this.eventReArmed,
      schedule: this.schedule,
    });
  }

  isDeferred(nowMs: number): boolean {
    return this.stalledSinceMs !== null && nowMs < this.nextAttemptAtMs;
  }

  stallAgeMs(nowMs: number): number | null {
    if (this.stalledSinceMs === null) {
      return null;
    }
    return Math.max(0, nowMs - this.stalledSinceMs);
  }

  reset(): void {
    this.noteLaneAnswered();
  }
}
