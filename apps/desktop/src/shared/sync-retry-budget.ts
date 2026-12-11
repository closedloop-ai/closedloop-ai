export const SyncRetryBudgetKind = {
  Attempts: "attempts",
  Age: "age",
  WallClock: "wall_clock",
} as const;
export type SyncRetryBudgetKind =
  (typeof SyncRetryBudgetKind)[keyof typeof SyncRetryBudgetKind];

export type SyncRetryBudget =
  | {
      kind: typeof SyncRetryBudgetKind.Attempts;
      permanent: boolean;
      maxAttempts: number;
    }
  | { kind: typeof SyncRetryBudgetKind.Age; ageHorizonMs: number }
  | { kind: typeof SyncRetryBudgetKind.WallClock; ceilingMs: number };

export type SyncRetryBudgetState = {
  attemptCount: number;
  originMs: number | null;
  nowMs: number;
};

export const SYNC_RETRY_BUDGET_FLOOR = 1;

function clampBudgetMagnitude(magnitude: number): number {
  if (!Number.isFinite(magnitude)) {
    return SYNC_RETRY_BUDGET_FLOOR;
  }
  return Math.max(SYNC_RETRY_BUDGET_FLOOR, Math.floor(magnitude));
}

function elapsedSinceOrigin(state: SyncRetryBudgetState): number | null {
  if (state.originMs === null || !Number.isFinite(state.originMs)) {
    return null;
  }
  if (!Number.isFinite(state.nowMs)) {
    return null;
  }
  return Math.max(0, state.nowMs - state.originMs);
}

export function isSyncRetryBudgetSpent(
  budget: SyncRetryBudget,
  state: SyncRetryBudgetState
): boolean {
  switch (budget.kind) {
    case SyncRetryBudgetKind.Attempts: {
      if (!budget.permanent) {
        return false;
      }
      if (!Number.isFinite(state.attemptCount)) {
        return false;
      }
      return state.attemptCount >= clampBudgetMagnitude(budget.maxAttempts);
    }
    case SyncRetryBudgetKind.Age: {
      const elapsedMs = elapsedSinceOrigin(state);
      return (
        elapsedMs !== null &&
        elapsedMs >= clampBudgetMagnitude(budget.ageHorizonMs)
      );
    }
    case SyncRetryBudgetKind.WallClock: {
      const elapsedMs = elapsedSinceOrigin(state);
      return (
        elapsedMs !== null &&
        elapsedMs >= clampBudgetMagnitude(budget.ceilingMs)
      );
    }
    default: {
      const unreachable: never = budget;
      throw new Error(`unmapped sync retry budget: ${String(unreachable)}`);
    }
  }
}

export function syncRetryBudgetRemainingMs(
  budget: SyncRetryBudget,
  state: SyncRetryBudgetState
): number | null {
  const elapsedMs = elapsedSinceOrigin(state);
  switch (budget.kind) {
    case SyncRetryBudgetKind.Attempts:
      return null;
    case SyncRetryBudgetKind.Age:
      return elapsedMs === null
        ? null
        : clampBudgetMagnitude(budget.ageHorizonMs) - elapsedMs;
    case SyncRetryBudgetKind.WallClock:
      return elapsedMs === null
        ? null
        : clampBudgetMagnitude(budget.ceilingMs) - elapsedMs;
    default: {
      const unreachable: never = budget;
      throw new Error(`unmapped sync retry budget: ${String(unreachable)}`);
    }
  }
}
