import { describe, expect, it } from "vitest";
import { resolveUsageSignal, UsageSignal } from "../usage-signal";

describe("resolveUsageSignal", () => {
  it("reports a measured positive count as Present", () => {
    expect(resolveUsageSignal(3, 0)).toBe(UsageSignal.Present);
  });

  it("reports a measured zero as None — the only state safe to deny", () => {
    expect(resolveUsageSignal(0, 0)).toBe(UsageSignal.None);
  });

  it("reports an explicit null count as Unknown, NOT as a zero", () => {
    expect(resolveUsageSignal(null, 0)).toBe(UsageSignal.Unknown);
  });

  it("reports an omitted count (version skew) as Unknown", () => {
    expect(resolveUsageSignal(undefined, 0)).toBe(UsageSignal.Unknown);
  });

  it("reports a non-finite count as Unknown rather than formatting it", () => {
    expect(resolveUsageSignal(Number.NaN, 0)).toBe(UsageSignal.Unknown);
  });

  it("treats attributed usage rows as evidence even when the count is unknown", () => {
    expect(resolveUsageSignal(null, 2)).toBe(UsageSignal.Present);
  });

  it("treats attributed usage rows as evidence even against a zero count", () => {
    expect(resolveUsageSignal(0, 2)).toBe(UsageSignal.Present);
  });
});
