import { describe, expect, it } from "vitest";
import {
  resolveSessionTokenTotal,
  sumSessionTokenCounters,
} from "./session-token-total";

const GOOD = { cacheRead: 300, cacheWrite: 40, input: 620, output: 640 };

describe("resolveSessionTokenTotal", () => {
  it("sums all four counters", () => {
    expect(resolveSessionTokenTotal(GOOD)).toBe(1600);
  });

  it.each([
    ["negative", -1],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])(
    "returns null when a counter is %s, rather than a total wrong by that term",
    (_label, bad) => {
      expect(resolveSessionTokenTotal({ ...GOOD, cacheRead: bad })).toBeNull();
    }
  );

  it("folds an ABSENT counter to 0 rather than dashing a version-skewed client", () => {
    expect(resolveSessionTokenTotal({ ...GOOD, cacheWrite: undefined })).toBe(
      1560
    );
  });

  it("still returns null for a counter that is PRESENT and unusable", () => {
    expect(resolveSessionTokenTotal({ ...GOOD, input: null })).toBeNull();
  });

  it("totals a genuinely empty cohort as 0, which is not the same as unknown", () => {
    expect(
      resolveSessionTokenTotal({
        cacheRead: 0,
        cacheWrite: 0,
        input: 0,
        output: 0,
      })
    ).toBe(0);
  });
});

describe("sumSessionTokenCounters", () => {
  it("folds an absent aggregate term to 0, because no rows really is zero", () => {
    expect(
      sumSessionTokenCounters({
        cacheRead: null,
        cacheWrite: undefined,
        input: 620,
        output: 640,
      })
    ).toBe(1260);
  });

  it("sums all four when present", () => {
    expect(sumSessionTokenCounters(GOOD)).toBe(1600);
  });
});
