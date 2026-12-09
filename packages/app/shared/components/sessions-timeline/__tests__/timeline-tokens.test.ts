import { describe, expect, it } from "vitest";
import { formatTimelineTokens } from "../pr-activity-timeline-helpers";

const TIER_LADDER: readonly [number, string][] = [
  [999, "999"],
  [1000, "1k"],
  [999_949, "999.9k"],
  [999_950, "1M"],
  [999_951, "1M"],
  [999_999, "1M"],
  [1_000_000, "1M"],
  [999_949_999, "999.9M"],
  [999_950_000, "1B"],
  [999_950_001, "1B"],
  [999_999_999, "1B"],
  [1_000_000_000, "1B"],
];

const NEGATIVE_LADDER: readonly [number, string][] = [
  [-1500, "-1.5k"],
  [-999_950, "-1M"],
];

const FRACTIONAL_INPUTS: readonly [number, string][] = [
  [999_949.6, "1M"],
  [0.4, "—"],
  [-0.4, "—"],
];

describe("formatTimelineTokens", () => {
  it.each(TIER_LADDER)("compacts %d tokens as %s", (value, expected) => {
    expect(formatTimelineTokens(value)).toBe(expected);
  });

  it.each(NEGATIVE_LADDER)("compacts %d tokens as %s", (value, expected) => {
    expect(formatTimelineTokens(value)).toBe(expected);
  });

  it.each(FRACTIONAL_INPUTS)(
    "rounds %d to whole tokens before compacting, giving %s",
    (value, expected) => {
      expect(formatTimelineTokens(value)).toBe(expected);
    }
  );

  it("keeps a dash for a split with no tokens rather than a real zero", () => {
    expect(formatTimelineTokens(0)).toBe("—");
  });

  it("keeps a dash when a bucket has no token figure at all", () => {
    expect(formatTimelineTokens(Number.NaN)).toBe("—");
  });
});
