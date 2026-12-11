import { describe, expect, it } from "vitest";
import {
  isSyncRetryBudgetSpent,
  SYNC_RETRY_BUDGET_FLOOR,
  type SyncRetryBudget,
  SyncRetryBudgetKind,
  syncRetryBudgetRemainingMs,
} from "../src/shared/sync-retry-budget.js";

const NOW_MS = 1_800_000_000_000;

const ONE_HOUR_MS = 3_600_000;
const ONE_DAY_MS = 86_400_000;

function attemptsBudget(
  maxAttempts: number,
  permanent = true
): SyncRetryBudget {
  return { kind: SyncRetryBudgetKind.Attempts, permanent, maxAttempts };
}

function stateAfter(attemptCount: number, originMs: number | null = null) {
  return { attemptCount, originMs, nowMs: NOW_MS };
}

describe("SyncRetryBudgetKind", () => {
  it("names exactly the three arms the standard defines", () => {
    expect(SyncRetryBudgetKind.Attempts).toBe("attempts");
    expect(SyncRetryBudgetKind.Age).toBe("age");
    expect(SyncRetryBudgetKind.WallClock).toBe("wall_clock");
    expect(Object.keys(SyncRetryBudgetKind)).toHaveLength(3);
  });
});

describe("isSyncRetryBudgetSpent — attempts arm", () => {
  it("is spent once the post-increment count reaches the cap", () => {
    expect(isSyncRetryBudgetSpent(attemptsBudget(3), stateAfter(3))).toBe(true);
  });

  it("is NOT spent one attempt short of the cap", () => {
    expect(isSyncRetryBudgetSpent(attemptsBudget(3), stateAfter(2))).toBe(
      false
    );
  });

  it("refuses to spend on a failure the lane did not attribute to the row", () => {
    expect(
      isSyncRetryBudgetSpent(attemptsBudget(3, false), stateAfter(99))
    ).toBe(false);
  });

  it("ignores the origin entirely — tries, not elapsed time", () => {
    const aDayOfStalling = {
      attemptCount: 1,
      originMs: NOW_MS - ONE_DAY_MS,
      nowMs: NOW_MS,
    };
    expect(isSyncRetryBudgetSpent(attemptsBudget(3), aDayOfStalling)).toBe(
      false
    );
  });
});

describe("isSyncRetryBudgetSpent — age and wall-clock arms", () => {
  it("spends an age horizon at exactly the horizon, not a millisecond later", () => {
    const budget: SyncRetryBudget = {
      kind: SyncRetryBudgetKind.Age,
      ageHorizonMs: ONE_DAY_MS,
    };
    expect(
      isSyncRetryBudgetSpent(budget, stateAfter(0, NOW_MS - ONE_DAY_MS))
    ).toBe(true);
    expect(
      isSyncRetryBudgetSpent(budget, stateAfter(0, NOW_MS - ONE_DAY_MS + 1))
    ).toBe(false);
  });

  it("spends a wall clock at exactly the ceiling, not a millisecond later", () => {
    const budget: SyncRetryBudget = {
      kind: SyncRetryBudgetKind.WallClock,
      ceilingMs: ONE_DAY_MS,
    };
    expect(
      isSyncRetryBudgetSpent(budget, stateAfter(0, NOW_MS - ONE_DAY_MS))
    ).toBe(true);
    expect(
      isSyncRetryBudgetSpent(budget, stateAfter(0, NOW_MS - ONE_DAY_MS + 1))
    ).toBe(false);
  });

  it("treats an UNKNOWN origin as unspent rather than expired", () => {
    const budget: SyncRetryBudget = {
      kind: SyncRetryBudgetKind.WallClock,
      ceilingMs: ONE_DAY_MS,
    };
    expect(isSyncRetryBudgetSpent(budget, stateAfter(0, null))).toBe(false);
    expect(isSyncRetryBudgetSpent(budget, stateAfter(0, Number.NaN))).toBe(
      false
    );
  });

  it("clamps a FUTURE origin to zero elapsed instead of leaving it negative", () => {
    const budget: SyncRetryBudget = {
      kind: SyncRetryBudgetKind.WallClock,
      ceilingMs: ONE_DAY_MS,
    };
    const skewed = stateAfter(0, NOW_MS + ONE_DAY_MS * 365);
    expect(isSyncRetryBudgetSpent(budget, skewed)).toBe(false);
    expect(syncRetryBudgetRemainingMs(budget, skewed)).toBe(ONE_DAY_MS);
  });
});

describe("isSyncRetryBudgetSpent — the whole impossible-magnitude set", () => {
  it("floors a zero, negative, or fractional attempt cap at one attempt", () => {
    expect(SYNC_RETRY_BUDGET_FLOOR).toBe(1);
    for (const corrupt of [0, -5, 0.5]) {
      expect(
        isSyncRetryBudgetSpent(attemptsBudget(corrupt), stateAfter(1))
      ).toBe(true);
    }
  });

  it("floors a NON-FINITE cap rather than letting it retry forever", () => {
    for (const corrupt of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        isSyncRetryBudgetSpent(attemptsBudget(corrupt), stateAfter(1))
      ).toBe(true);
    }
  });

  it("floors a corrupt time horizon the same way, on both time arms", () => {
    const oneMsAgo = stateAfter(0, NOW_MS - 1);
    for (const corrupt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        isSyncRetryBudgetSpent(
          { kind: SyncRetryBudgetKind.Age, ageHorizonMs: corrupt },
          oneMsAgo
        )
      ).toBe(true);
      expect(
        isSyncRetryBudgetSpent(
          { kind: SyncRetryBudgetKind.WallClock, ceilingMs: corrupt },
          oneMsAgo
        )
      ).toBe(true);
    }
  });

  it("does not spend an attempts budget on a non-finite COUNT", () => {
    expect(
      isSyncRetryBudgetSpent(attemptsBudget(3), stateAfter(Number.NaN))
    ).toBe(false);
  });
});

describe("syncRetryBudgetRemainingMs", () => {
  it("reports the remainder of a time budget", () => {
    expect(
      syncRetryBudgetRemainingMs(
        { kind: SyncRetryBudgetKind.WallClock, ceilingMs: ONE_DAY_MS },
        stateAfter(0, NOW_MS - ONE_HOUR_MS)
      )
    ).toBe(82_800_000);
  });

  it("goes NEGATIVE past the ceiling instead of clamping to zero", () => {
    expect(
      syncRetryBudgetRemainingMs(
        { kind: SyncRetryBudgetKind.WallClock, ceilingMs: ONE_DAY_MS },
        stateAfter(0, NOW_MS - ONE_DAY_MS - ONE_HOUR_MS)
      )
    ).toBe(-ONE_HOUR_MS);
  });

  it("has no answer for an attempts budget, and says so with null", () => {
    expect(syncRetryBudgetRemainingMs(attemptsBudget(3), stateAfter(1))).toBe(
      null
    );
  });

  it("has no answer for an unknown origin, and says so with null", () => {
    expect(
      syncRetryBudgetRemainingMs(
        { kind: SyncRetryBudgetKind.Age, ageHorizonMs: ONE_DAY_MS },
        stateAfter(0, null)
      )
    ).toBe(null);
  });
});
