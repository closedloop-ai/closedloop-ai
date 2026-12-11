import { describe, expect, it } from "vitest";
import { compareSlugValues, NAME_SORT_OPTIONS } from "../sort-comparators";

describe("compareSlugValues", () => {
  describe("natural numeric sort", () => {
    it("sorts numeric suffixes naturally rather than lexicographically", () => {
      expect(compareSlugValues("FEA-1", "FEA-2")).toBeLessThan(0);
      expect(compareSlugValues("FEA-2", "FEA-10")).toBeLessThan(0);
      expect(compareSlugValues("FEA-10", "FEA-1")).toBeGreaterThan(0);
    });
  });

  describe("cross-prefix sort", () => {
    it("sorts alphabetically by prefix", () => {
      expect(compareSlugValues("FEA-1", "PLN-1")).toBeLessThan(0);
      expect(compareSlugValues("PLN-1", "PRD-1")).toBeLessThan(0);
      expect(compareSlugValues("FEA-1", "PRD-1")).toBeLessThan(0);
    });
  });

  describe("equal values", () => {
    it("returns 0 for identical slugs", () => {
      expect(compareSlugValues("FEA-1", "FEA-1")).toBe(0);
    });
  });

  describe("null handling", () => {
    it("sorts null after real values", () => {
      expect(compareSlugValues("FEA-1", null)).toBeLessThan(0);
      expect(compareSlugValues(null, "FEA-1")).toBeGreaterThan(0);
    });

    it("returns 0 when both are null", () => {
      expect(compareSlugValues(null, null)).toBe(0);
    });
  });

  describe("undefined handling", () => {
    it("sorts undefined after real values", () => {
      expect(compareSlugValues("PLN-5", undefined)).toBeLessThan(0);
      expect(compareSlugValues(undefined, "PLN-5")).toBeGreaterThan(0);
    });

    it("returns 0 when both are undefined", () => {
      expect(compareSlugValues(undefined, undefined)).toBe(0);
    });
  });
});

describe("NAME_SORT_OPTIONS", () => {
  it("contains three entries with correct keys and labels", () => {
    expect(NAME_SORT_OPTIONS).toHaveLength(3);
    expect(NAME_SORT_OPTIONS[0]).toEqual({ key: "title", label: "Name" });
    expect(NAME_SORT_OPTIONS[1]).toEqual({ key: "status", label: "Status" });
    expect(NAME_SORT_OPTIONS[2]).toEqual({ key: "slug", label: "ID" });
  });
});
