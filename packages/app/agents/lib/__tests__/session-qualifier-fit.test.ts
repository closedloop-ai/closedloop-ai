import { describe, expect, it } from "vitest";
import {
  estimateQualifierChipWidthPx,
  resolveVisibleQualifierCount,
} from "../session-qualifier-fit";

const SHORT = "Local only";
const LONG = "Transcript still syncing";
const AWAITING = "Awaiting input";
const FLOOR_CONTENT_WIDTH_PX = 116;
const WIDE_CONTENT_WIDTH_PX = 400;

describe("resolveVisibleQualifierCount", () => {
  it("shows every chip when the width holds them all", () => {
    expect(
      resolveVisibleQualifierCount([AWAITING, SHORT], WIDE_CONTENT_WIDTH_PX)
    ).toBe(2);
  });

  it("shows MORE chips as the track widens — the property a fixed cap could not have", () => {
    const labels = [AWAITING, SHORT, LONG];
    const atFloor = resolveVisibleQualifierCount(
      labels,
      FLOOR_CONTENT_WIDTH_PX
    );
    const atWidth = resolveVisibleQualifierCount(labels, WIDE_CONTENT_WIDTH_PX);
    expect(atWidth).toBeGreaterThan(atFloor);
  });

  it("collapses to the leading chip at the track floor, so the most actionable state stays visible", () => {
    expect(
      resolveVisibleQualifierCount([AWAITING, SHORT], FLOOR_CONTENT_WIDTH_PX)
    ).toBe(1);
  });

  it("reserves room for the counter, so the last visible chip never sits under it", () => {
    const twoChipsPx =
      estimateQualifierChipWidthPx(AWAITING) +
      estimateQualifierChipWidthPx(SHORT) +
      8;
    expect(
      resolveVisibleQualifierCount([AWAITING, SHORT, LONG], twoChipsPx)
    ).toBe(1);
  });

  it("never hides the only qualifier a row has behind a counter", () => {
    expect(resolveVisibleQualifierCount([LONG], 10)).toBe(1);
  });

  it("returns zero for a row with no qualifiers", () => {
    expect(resolveVisibleQualifierCount([], WIDE_CONTENT_WIDTH_PX)).toBe(0);
  });

  it("falls back to a single chip when the cell has not been measured", () => {
    expect(resolveVisibleQualifierCount([AWAITING, SHORT, LONG], 0)).toBe(1);
  });

  it("treats a non-finite width as unmeasured rather than as unlimited room", () => {
    expect(resolveVisibleQualifierCount([AWAITING, SHORT], Number.NaN)).toBe(1);
    expect(
      resolveVisibleQualifierCount([AWAITING, SHORT], Number.NEGATIVE_INFINITY)
    ).toBe(1);
  });
});

describe("estimateQualifierChipWidthPx", () => {
  it("grows with the label, so a longer verdict costs more of the track", () => {
    expect(estimateQualifierChipWidthPx(LONG)).toBeGreaterThan(
      estimateQualifierChipWidthPx(SHORT)
    );
  });

  it("charges for chip chrome even on an empty label", () => {
    expect(estimateQualifierChipWidthPx("")).toBeGreaterThan(0);
  });
});
