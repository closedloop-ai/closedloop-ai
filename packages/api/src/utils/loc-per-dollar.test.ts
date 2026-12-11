import { describe, expect, it } from "vitest";
import {
  LOC_PER_DOLLAR_LABEL,
  legacyKlocPerDollarFromLoc,
  locPerDollarFromCoercedLines,
  locPerDollarFromLegacyKlocPerDollar,
  locPerDollarFromLines,
  locPerDollarNumeratorLines,
  resolveLocPerDollar,
  resolveSessionMergedAuthoredPrLoc,
} from "./loc-per-dollar.ts";

describe("locPerDollarFromLines (ISS-4667)", () => {
  it("divides lines by cost with NO divide-by-1000", () => {
    expect(locPerDollarFromLines(1000, 2)).toBeCloseTo(500, 10);
    expect(locPerDollarFromLines(5000, 2.5)).toBeCloseTo(2000, 10);
  });

  it("keeps the reported session non-zero (4,004 lines / $4,574.72)", () => {
    const value = locPerDollarFromLines(4004, 4574.72);
    expect(value).not.toBeNull();
    expect(value).toBeCloseTo(0.875, 3);
    expect(value).toBeGreaterThan(0);
  });

  it("returns null when there is no cost to divide by", () => {
    expect(locPerDollarFromLines(1000, 0)).toBeNull();
    expect(locPerDollarFromLines(1000, -1)).toBeNull();
  });

  it("divides a MEASURED zero numerator into a real 0", () => {
    expect(locPerDollarFromLines(0, 5)).toBe(0);
  });

  it("returns null for a NOT KNOWABLE numerator rather than a fabricated 0", () => {
    expect(locPerDollarFromLines(null, 5)).toBeNull();
  });

  it("refuses an impossible negative line count", () => {
    expect(locPerDollarFromLines(-10, 5)).toBeNull();
  });

  it("returns null for non-finite inputs instead of NaN/Infinity", () => {
    expect(locPerDollarFromLines(Number.NaN, 5)).toBeNull();
    expect(locPerDollarFromLines(1000, Number.NaN)).toBeNull();
    expect(locPerDollarFromLines(1000, Number.POSITIVE_INFINITY)).toBeNull();
    expect(locPerDollarFromLines(Number.POSITIVE_INFINITY, 5)).toBeNull();
  });

  it("is never inverted — more lines for the same cost scores higher", () => {
    const cheap = locPerDollarFromLines(2000, 10);
    const expensive = locPerDollarFromLines(1000, 10);
    expect(cheap).not.toBeNull();
    expect(expensive).not.toBeNull();
    expect(cheap as number).toBeGreaterThan(expensive as number);
  });
});

describe("locPerDollarFromLegacyKlocPerDollar (ISS-4667 version skew)", () => {
  it("scales a legacy thousand-lines-per-dollar value into LOC/$", () => {
    expect(locPerDollarFromLegacyKlocPerDollar(0.000_875)).toBeCloseTo(
      0.875,
      10
    );
    expect(locPerDollarFromLegacyKlocPerDollar(2)).toBeCloseTo(2000, 10);
  });

  it("keeps an old producer's unavailable as null, never a fabricated number, and rejects nonpositive legacy input", () => {
    for (const bad of [null, undefined, Number.NaN, 0, -0.5]) {
      expect(locPerDollarFromLegacyKlocPerDollar(bad)).toBeNull();
    }
  });
});

describe("resolveLocPerDollar (ISS-4667 version skew)", () => {
  it("prefers the canonical value when the producer sends it", () => {
    expect(resolveLocPerDollar(0.88, 999)).toBeCloseTo(0.88, 10);
  });

  it("preserves an explicit canonical null as the producer's unavailable", () => {
    expect(resolveLocPerDollar(null, 2)).toBeNull();
  });

  it("falls back to the legacy value when the canonical field is omitted", () => {
    expect(resolveLocPerDollar(undefined, 0.000_875)).toBeCloseTo(0.875, 10);
  });

  it("returns null when the payload carries neither value", () => {
    expect(resolveLocPerDollar(undefined, undefined)).toBeNull();
  });

  it("normalizes a malformed negative/non-finite canonical to null without falling through to legacy", () => {
    expect(resolveLocPerDollar(-1, 999)).toBeNull();
    expect(resolveLocPerDollar(Number.NaN, 999)).toBeNull();
    expect(resolveLocPerDollar(Number.POSITIVE_INFINITY, 999)).toBeNull();
  });

  it("passes a MEASURED canonical zero through instead of collapsing it to unavailable", () => {
    expect(resolveLocPerDollar(0, 999)).toBe(0);
  });
});

describe("locPerDollarFromCoercedLines (ISS-9980 no-tri-state callers)", () => {
  it("divides a positive numerator exactly as the shared helper does", () => {
    expect(locPerDollarFromCoercedLines(1000, 2)).toBeCloseTo(500, 10);
  });

  it("refuses a zero numerator it cannot tell apart from never-measured", () => {
    expect(locPerDollarFromCoercedLines(0, 5)).toBeNull();
  });

  it("refuses a negative or non-finite numerator", () => {
    expect(locPerDollarFromCoercedLines(-10, 5)).toBeNull();
    expect(locPerDollarFromCoercedLines(Number.NaN, 5)).toBeNull();
    expect(
      locPerDollarFromCoercedLines(Number.POSITIVE_INFINITY, 5)
    ).toBeNull();
  });

  it("refuses an absent or nonpositive denominator", () => {
    expect(locPerDollarFromCoercedLines(1000, 0)).toBeNull();
    expect(locPerDollarFromCoercedLines(1000, -1)).toBeNull();
  });
});

describe("resolveSessionMergedAuthoredPrLoc (ISS-9980 malformed wire input)", () => {
  it("reports a genuine zero from the merge-gated key as MEASURED", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({ mergedAuthoredPrLinesChanged: 0 })
    ).toEqual({ lines: 0, merged: true });
  });

  it("treats an impossible merged count as NOT KNOWABLE, not as a measured zero", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({
        mergedAuthoredPrLinesChanged: Number.NaN,
      }).merged
    ).toBe(false);
    expect(
      resolveSessionMergedAuthoredPrLoc({
        mergedAuthoredPrLinesChanged: Number.POSITIVE_INFINITY,
      }).merged
    ).toBe(false);
    expect(
      resolveSessionMergedAuthoredPrLoc({ mergedAuthoredPrLinesChanged: -5 })
        .merged
    ).toBe(false);
  });

  it("does not let the legacy key answer the merged question", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({ authoredPrLinesChanged: 400 })
    ).toEqual({ lines: 400, merged: false });
  });
});

describe("legacyKlocPerDollarFromLoc (ISS-4667 emit-side version skew)", () => {
  it("scales a canonical LOC per dollar back down into the legacy thousand-line alias", () => {
    expect(legacyKlocPerDollarFromLoc(0.875)).toBeCloseTo(0.000_875, 10);
    expect(legacyKlocPerDollarFromLoc(2000)).toBeCloseTo(2, 10);
  });

  it("round-trips with locPerDollarFromLegacyKlocPerDollar", () => {
    const loc = 0.875;
    const legacy = legacyKlocPerDollarFromLoc(loc);
    expect(legacy).not.toBeNull();
    expect(locPerDollarFromLegacyKlocPerDollar(legacy)).toBeCloseTo(loc, 10);
  });

  it("keeps an unavailable canonical as null, never a fabricated legacy number", () => {
    for (const bad of [
      null,
      undefined,
      Number.NaN,
      0,
      -0.5,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(legacyKlocPerDollarFromLoc(bad)).toBeNull();
    }
  });
});

describe("LOC_PER_DOLLAR_LABEL", () => {
  it("is the canonical lines-per-dollar label", () => {
    expect(LOC_PER_DOLLAR_LABEL).toBe("LOC / $");
  });
});

describe("locPerDollarNumeratorLines (ISS-9964 / ISS-9980)", () => {
  it("counts the merge-gated field even when the legacy one is larger", () => {
    expect(
      locPerDollarNumeratorLines({
        mergedAuthoredPrLinesChanged: 8000,
        authoredPrLinesChanged: 12_000,
      })
    ).toBe(8000);
  });

  it("returns a MEASURED 0 when the merge-gated field says nothing merged", () => {
    expect(
      locPerDollarNumeratorLines({
        mergedAuthoredPrLinesChanged: 0,
        authoredPrLinesChanged: 8000,
      })
    ).toBe(0);
  });

  it("returns null when no producer supplied the merge-gated count", () => {
    expect(locPerDollarNumeratorLines({})).toBeNull();
    expect(
      locPerDollarNumeratorLines({ mergedAuthoredPrLinesChanged: null })
    ).toBeNull();
  });

  it("returns null for a version-skewed producer sending only the legacy key", () => {
    expect(
      locPerDollarNumeratorLines({ authoredPrLinesChanged: 8000 })
    ).toBeNull();
  });

  it("treats a malformed merge-gated value as NOT KNOWABLE, never as a measured 0", () => {
    expect(
      locPerDollarNumeratorLines({
        mergedAuthoredPrLinesChanged: Number.NaN,
      })
    ).toBeNull();
    expect(
      locPerDollarNumeratorLines({
        mergedAuthoredPrLinesChanged: Number.POSITIVE_INFINITY,
      })
    ).toBeNull();
    expect(
      locPerDollarNumeratorLines({ mergedAuthoredPrLinesChanged: -5 })
    ).toBeNull();
  });
});

describe("resolveSessionMergedAuthoredPrLoc (ISS-6114)", () => {
  it("reports the canonical key as merged, including an explicit 0", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({
        mergedAuthoredPrLinesChanged: 0,
        authoredPrLinesChanged: 8000,
      })
    ).toEqual({ lines: 0, merged: true });
  });

  it("falls back to the deprecated key and reports NOT merged", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({ authoredPrLinesChanged: 25 })
    ).toEqual({ lines: 25, merged: false });
  });

  it("treats an explicit null canonical key as absent, not as merged", () => {
    expect(
      resolveSessionMergedAuthoredPrLoc({
        mergedAuthoredPrLinesChanged: null,
        authoredPrLinesChanged: 25,
      })
    ).toEqual({ lines: 25, merged: false });
  });

  it("answers 0 / not merged when neither key is present", () => {
    expect(resolveSessionMergedAuthoredPrLoc({})).toEqual({
      lines: 0,
      merged: false,
    });
  });
});
