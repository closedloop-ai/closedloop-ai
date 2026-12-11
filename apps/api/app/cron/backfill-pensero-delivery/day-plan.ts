import { toIsoDateOnly } from "@/lib/date-only";

const MS_PER_DAY = 86_400_000;

export const BackfillDayReason = {
  Today: "today",
  Backward: "backward",
  Recheck: "recheck",
} as const;
export type BackfillDayReason =
  (typeof BackfillDayReason)[keyof typeof BackfillDayReason];

export type PlannedBackfillDay = {
  readonly day: string;
  readonly reason: BackfillDayReason;
};

export type BackfillCursors = {
  readonly backwardCursor: string | null;
  readonly recheckCursor: string | null;
};

export type BackfillDayPlanInput = {
  readonly today: Date;
  readonly cursors: BackfillCursors;
  readonly attemptedDays: readonly string[];
  readonly maxDays: number;
  readonly backwardDaysPerRun: number;
};

export type BackfillDayPlan = {
  readonly days: readonly PlannedBackfillDay[];
  readonly continuationPending: boolean;
};

export const DEFAULT_MAX_DAYS_PER_RUN = 14;

export const DEFAULT_BACKWARD_DAYS_PER_RUN = 7;

export function planBackfillDays(input: BackfillDayPlanInput): BackfillDayPlan {
  const maxDays = clampPositive(input.maxDays, DEFAULT_MAX_DAYS_PER_RUN);
  const backwardBudget = Math.min(
    clampPositive(input.backwardDaysPerRun, DEFAULT_BACKWARD_DAYS_PER_RUN),
    maxDays
  );

  const today = toIsoDateOnly(input.today);
  const days: PlannedBackfillDay[] = [
    { day: today, reason: BackfillDayReason.Today },
  ];
  const planned = new Set<string>([today]);

  const backwardDays = planBackwardDays({
    today,
    backwardCursor: input.cursors.backwardCursor,
    budget: Math.min(backwardBudget, maxDays - days.length),
  });
  for (const day of backwardDays) {
    if (!planned.has(day)) {
      days.push({ day, reason: BackfillDayReason.Backward });
      planned.add(day);
    }
  }

  const recheckDays = planRecheckDays({
    attemptedDays: input.attemptedDays,
    recheckCursor: input.cursors.recheckCursor,
    excluded: planned,
    budget: maxDays - days.length,
  });
  for (const day of recheckDays) {
    days.push({ day, reason: BackfillDayReason.Recheck });
    planned.add(day);
  }

  return {
    days,
    continuationPending: days.length >= maxDays,
  };
}

export type BackwardDayAttempt = {
  readonly day: string;
  readonly succeeded: boolean;
};

export function advanceBackwardCursor(
  currentCursor: string | null,
  backwardAttempts: readonly BackwardDayAttempt[]
): string | null {
  let advanced = currentCursor;
  for (const attempt of backwardAttempts) {
    if (!attempt.succeeded) {
      break;
    }
    if (advanced === null || attempt.day < advanced) {
      advanced = attempt.day;
    }
  }
  return advanced;
}

export function advanceRecheckCursor(
  currentCursor: string | null,
  recheckedDaysInWalkOrder: readonly string[]
): string | null {
  return recheckedDaysInWalkOrder.at(-1) ?? currentCursor;
}

function planBackwardDays(input: {
  today: string;
  backwardCursor: string | null;
  budget: number;
}): string[] {
  if (input.budget <= 0) {
    return [];
  }
  const anchor = input.backwardCursor ?? input.today;
  const days: string[] = [];
  let cursorMs = Date.parse(`${anchor}T00:00:00.000Z`);
  if (Number.isNaN(cursorMs)) {
    return [];
  }
  for (let taken = 0; taken < input.budget; taken += 1) {
    cursorMs -= MS_PER_DAY;
    days.push(toIsoDateOnly(new Date(cursorMs)));
  }
  return days;
}

function planRecheckDays(input: {
  attemptedDays: readonly string[];
  recheckCursor: string | null;
  excluded: ReadonlySet<string>;
  budget: number;
}): string[] {
  if (input.budget <= 0) {
    return [];
  }
  const ordered = [...input.attemptedDays].sort();
  if (ordered.length === 0) {
    return [];
  }
  const cursor = input.recheckCursor;
  const startIndex = cursor ? ordered.findIndex((day) => day > cursor) : 0;
  const from = startIndex === -1 ? 0 : startIndex;

  const picked: string[] = [];
  for (let offset = 0; offset < ordered.length; offset += 1) {
    if (picked.length >= input.budget) {
      break;
    }
    const day = ordered[(from + offset) % ordered.length];
    if (!input.excluded.has(day)) {
      picked.push(day);
    }
  }
  return picked;
}

function clampPositive(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}
