import { exponentialBackoffMs } from "./exponential-backoff.js";
import {
  isSyncRetryBudgetSpent,
  type SyncRetryBudget,
  SyncRetryBudgetKind,
  syncRetryBudgetRemainingMs,
} from "./sync-retry-budget.js";

export const LANE_STALL_CEILING_MS = 24 * 60 * 60_000;

export const LANE_STALL_RETRY_FLOOR_MS = 5 * 60_000;

export const LANE_STALL_MAX_RETRY_MS = 60 * 60_000;

export type LaneStallSchedule = {
  floorMs: number;
  maxRetryMs: number;
  ceilingMs: number;
};

export const DEFAULT_LANE_STALL_SCHEDULE: LaneStallSchedule = {
  floorMs: LANE_STALL_RETRY_FLOOR_MS,
  maxRetryMs: LANE_STALL_MAX_RETRY_MS,
  ceilingMs: LANE_STALL_CEILING_MS,
};

export function laneStallBudget(
  schedule: LaneStallSchedule = DEFAULT_LANE_STALL_SCHEDULE
): SyncRetryBudget {
  return {
    kind: SyncRetryBudgetKind.WallClock,
    ceilingMs: schedule.ceilingMs,
  };
}

export function laneStallRetryMs(
  stallAgeMs: number,
  schedule: LaneStallSchedule = DEFAULT_LANE_STALL_SCHEDULE
): number {
  const age = Number.isFinite(stallAgeMs) && stallAgeMs > 0 ? stallAgeMs : 0;
  const floorMs = Number.isFinite(schedule.floorMs)
    ? Math.max(1, schedule.floorMs)
    : LANE_STALL_RETRY_FLOOR_MS;
  const rung = 1 + Math.floor(Math.log2(age / floorMs + 1));
  return exponentialBackoffMs(rung, floorMs, schedule.maxRetryMs);
}

export type LaneStallClockInput = {
  stalledSinceMs: number | null;
  nowMs: number;
  schedule?: LaneStallSchedule;
};

export type LaneStallWindow = {
  startedAtMs: number;
  elapsedMs: number;
  expired: boolean;
  opened: boolean;
};

export function laneStallWindow(input: LaneStallClockInput): LaneStallWindow {
  const schedule = input.schedule ?? DEFAULT_LANE_STALL_SCHEDULE;
  const recorded = input.stalledSinceMs;
  const readable = recorded !== null && Number.isFinite(recorded);
  const startedAtMs = readable ? Math.min(recorded, input.nowMs) : input.nowMs;
  const state = { attemptCount: 0, originMs: startedAtMs, nowMs: input.nowMs };
  return {
    startedAtMs,
    elapsedMs: Math.max(0, input.nowMs - startedAtMs),
    expired: isSyncRetryBudgetSpent(laneStallBudget(schedule), state),
    opened: !readable,
  };
}

export function laneStallDelayMs(
  input: LaneStallClockInput & { retryAfterMs?: number }
): number {
  const schedule = input.schedule ?? DEFAULT_LANE_STALL_SCHEDULE;
  const window = laneStallWindow(input);
  const staged = laneStallRetryMs(window.elapsedMs, schedule);
  const requested =
    input.retryAfterMs !== undefined && Number.isFinite(input.retryAfterMs)
      ? Math.min(Math.max(0, input.retryAfterMs), schedule.ceilingMs)
      : 0;
  const desired = Math.max(staged, requested);
  const remainingMs = syncRetryBudgetRemainingMs(laneStallBudget(schedule), {
    attemptCount: 0,
    originMs: window.startedAtMs,
    nowMs: input.nowMs,
  });
  if (remainingMs !== null && remainingMs > 0) {
    return Math.min(desired, remainingMs);
  }
  return desired;
}
