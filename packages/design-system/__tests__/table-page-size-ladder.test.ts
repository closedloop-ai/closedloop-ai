import { describe, expect, it } from "vitest";
import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "../components/ui/table-page-size-select";

describe("resolveLegalTablePageSize", () => {
  it("keeps a size the ladder still offers", () => {
    expect(
      resolveLegalTablePageSize(500, TABLE_PAGE_SIZE_OPTIONS_EXTENDED)
    ).toBe(500);
  });

  it("degrades a size the ladder no longer offers to the nearest rung", () => {
    expect(resolveLegalTablePageSize(500, TABLE_PAGE_SIZE_OPTIONS)).toBe(100);
    expect(resolveLegalTablePageSize(250, TABLE_PAGE_SIZE_OPTIONS)).toBe(100);
  });

  it("chooses the nearest rung in both directions, not merely the largest", () => {
    expect(resolveLegalTablePageSize(30, TABLE_PAGE_SIZE_OPTIONS)).toBe(25);
    expect(resolveLegalTablePageSize(60, TABLE_PAGE_SIZE_OPTIONS)).toBe(50);
    expect(resolveLegalTablePageSize(1000, TABLE_PAGE_SIZE_OPTIONS)).toBe(100);
  });

  it("breaks an exact tie downward", () => {
    expect(resolveLegalTablePageSize(37, TABLE_PAGE_SIZE_OPTIONS)).toBe(25);
    expect(resolveLegalTablePageSize(75, TABLE_PAGE_SIZE_OPTIONS)).toBe(50);
  });

  it("falls back to the first rung for a value no arithmetic can rank", () => {
    const firstRung = TABLE_PAGE_SIZE_OPTIONS[0];
    expect(resolveLegalTablePageSize(Number.NaN, TABLE_PAGE_SIZE_OPTIONS)).toBe(
      firstRung
    );
    expect(resolveLegalTablePageSize(0, TABLE_PAGE_SIZE_OPTIONS)).toBe(
      firstRung
    );
    expect(
      resolveLegalTablePageSize(
        Number.POSITIVE_INFINITY,
        TABLE_PAGE_SIZE_OPTIONS
      )
    ).toBe(firstRung);
  });
});
