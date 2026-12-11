import { resolvePaginationBounds } from "@closedloop-ai/design-system/components/ui/table-pagination-v2";
import { describe, expect, it } from "vitest";

describe("resolvePaginationBounds", () => {
  it("passes a well-formed page through untouched", () => {
    expect(resolvePaginationBounds(2, 5)).toEqual({
      safePage: 2,
      safeTotalPages: 5,
      canPrev: true,
      canNext: true,
    });
  });

  it("clamps an underflowing page up to the first page", () => {
    expect(resolvePaginationBounds(-7, 5)).toEqual({
      safePage: 0,
      safeTotalPages: 5,
      canPrev: false,
      canNext: true,
    });
  });

  it("clamps an overflowing page down to the last page", () => {
    expect(resolvePaginationBounds(99, 5)).toEqual({
      safePage: 4,
      safeTotalPages: 5,
      canPrev: true,
      canNext: false,
    });
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("falls back to the first page for a %s page", (_label, page) => {
    expect(resolvePaginationBounds(page, 5).safePage).toBe(0);
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
  ])("falls back to a single page for a %s total", (_label, totalPages) => {
    expect(resolvePaginationBounds(0, totalPages)).toEqual({
      safePage: 0,
      safeTotalPages: 1,
      canPrev: false,
      canNext: false,
    });
  });

  it("truncates a fractional page rather than rounding past the last page", () => {
    expect(resolvePaginationBounds(4.9, 5).safePage).toBe(4);
    expect(resolvePaginationBounds(0.9, 5).safePage).toBe(0);
  });

  it("truncates a fractional total instead of admitting a partial page", () => {
    expect(resolvePaginationBounds(0, 5.9).safeTotalPages).toBe(5);
  });

  it("treats a zero or negative total as one page", () => {
    expect(resolvePaginationBounds(3, 0)).toEqual({
      safePage: 0,
      safeTotalPages: 1,
      canPrev: false,
      canNext: false,
    });
    expect(resolvePaginationBounds(3, -4).safeTotalPages).toBe(1);
  });
});
