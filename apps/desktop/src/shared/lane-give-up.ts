import { exponentialBackoffMs } from "./exponential-backoff.js";
import {
  DEFAULT_LANE_STALL_SCHEDULE,
  type LaneStallSchedule,
  laneStallBudget,
} from "./lane-stall-clock.js";
import { isSyncRetryBudgetSpent } from "./sync-retry-budget.js";

export type LaneGiveUpInput = {
  stalledSinceMs: number | null;
  gaveUpAtMs: number | null;
  nowMs: number;
  schedule?: LaneStallSchedule;
};

export type LaneGiveUpState = {
  givenUp: boolean;
  gaveUpAtMs: number | null;
  elapsedMs: number;
};

export const LaneReArmTrigger = {
  Event: "event",
  Window: "window",
} as const;
export type LaneReArmTrigger =
  (typeof LaneReArmTrigger)[keyof typeof LaneReArmTrigger];

export type LaneReArmInput = {
  gaveUpAtMs: number | null;
  giveUpCount: number;
  nowMs: number;
  eventFired: boolean;
  schedule?: LaneStallSchedule;
};

export function laneGiveUpReached(input: LaneGiveUpInput): boolean {
  return isSyncRetryBudgetSpent(
    laneStallBudget(input.schedule ?? DEFAULT_LANE_STALL_SCHEDULE),
    {
      attemptCount: 0,
      originMs: input.stalledSinceMs,
      nowMs: input.nowMs,
    }
  );
}

export function laneGiveUpState(input: LaneGiveUpInput): LaneGiveUpState {
  const recorded = input.gaveUpAtMs;
  const readable = recorded !== null && Number.isFinite(recorded);
  if (readable) {
    const anchoredMs = Math.min(recorded, input.nowMs);
    return {
      givenUp: true,
      gaveUpAtMs: anchoredMs,
      elapsedMs: Math.max(0, input.nowMs - anchoredMs),
    };
  }
  if (!laneGiveUpReached(input)) {
    return { givenUp: false, gaveUpAtMs: null, elapsedMs: 0 };
  }
  return { givenUp: true, gaveUpAtMs: input.nowMs, elapsedMs: 0 };
}

export function laneReArmDelayMs(
  giveUpCount: number,
  schedule: LaneStallSchedule = DEFAULT_LANE_STALL_SCHEDULE
): number {
  return exponentialBackoffMs(
    giveUpCount,
    schedule.floorMs,
    schedule.ceilingMs
  );
}

export function laneReArmed(input: LaneReArmInput): LaneReArmTrigger | null {
  const recorded = input.gaveUpAtMs;
  if (recorded === null || !Number.isFinite(recorded)) {
    return null;
  }
  if (input.eventFired) {
    return LaneReArmTrigger.Event;
  }
  const schedule = input.schedule ?? DEFAULT_LANE_STALL_SCHEDULE;
  const elapsedMs = Math.max(0, input.nowMs - Math.min(recorded, input.nowMs));
  const count = Number.isFinite(input.giveUpCount) ? input.giveUpCount : 1;
  if (elapsedMs >= laneReArmDelayMs(count, schedule)) {
    return LaneReArmTrigger.Window;
  }
  return null;
}

export const LaneGiveUpStampDefect = {
  Unreadable: "unreadable",
  Future: "future",
} as const;
export type LaneGiveUpStampDefect =
  (typeof LaneGiveUpStampDefect)[keyof typeof LaneGiveUpStampDefect];

export type LaneGiveUpStampRead = {
  gaveUpAtMs: number | null;
  storedMs: number | null;
  defect: LaneGiveUpStampDefect | null;
};

export function readLaneGiveUpStamp(
  laneGaveUpAt: string | undefined,
  nowMs: number
): LaneGiveUpStampRead {
  const parsedMs = laneGaveUpAt ? Date.parse(laneGaveUpAt) : Number.NaN;
  if (!Number.isFinite(parsedMs)) {
    return {
      gaveUpAtMs: null,
      storedMs: null,
      defect: laneGaveUpAt ? LaneGiveUpStampDefect.Unreadable : null,
    };
  }
  if (parsedMs > nowMs) {
    return {
      gaveUpAtMs: nowMs,
      storedMs: parsedMs,
      defect: LaneGiveUpStampDefect.Future,
    };
  }
  return { gaveUpAtMs: parsedMs, storedMs: parsedMs, defect: null };
}
