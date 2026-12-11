import { describe, expect, it } from "vitest";
import { DATE_RANGES } from "../../../shared/lib/format-utils";
import { parseSessionDateRangeParam } from "../session-date-range-param";

describe("parseSessionDateRangeParam", () => {
  it("accepts every canonical range", () => {
    for (const range of DATE_RANGES) {
      expect(parseSessionDateRangeParam(range)).toBe(range);
    }
  });

  it("defers to the saved range when the param is absent", () => {
    expect(parseSessionDateRangeParam(null)).toBeNull();
    expect(parseSessionDateRangeParam(undefined)).toBeNull();
  });

  it("defers to the saved range for a value outside the contract", () => {
    expect(parseSessionDateRangeParam("14d")).toBeNull();
    expect(parseSessionDateRangeParam("")).toBeNull();
    expect(parseSessionDateRangeParam("ALL")).toBeNull();
  });
});
