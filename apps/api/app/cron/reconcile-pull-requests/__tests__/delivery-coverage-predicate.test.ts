import { describe, expect, it } from "vitest";
import {
  DELIVERY_COVERAGE_LOC_FIELDS,
  hasCompleteDeliveryCoverageLoc,
  isDeliveryCoverageCovered,
} from "../delivery-coverage-predicate";

const COMPLETE_LOC = { additions: 10, deletions: 2 } as const;

describe("hasCompleteDeliveryCoverageLoc", () => {
  it("requires every declared LOC field", () => {
    expect(hasCompleteDeliveryCoverageLoc(COMPLETE_LOC)).toBe(true);
  });

  it("is false when ANY single field is null", () => {
    for (const { field } of DELIVERY_COVERAGE_LOC_FIELDS) {
      expect(
        hasCompleteDeliveryCoverageLoc({ ...COMPLETE_LOC, [field]: null })
      ).toBe(false);
    }
  });

  it("counts a real zero as present", () => {
    expect(hasCompleteDeliveryCoverageLoc({ additions: 0, deletions: 0 })).toBe(
      true
    );
  });
});

describe("isDeliveryCoverageCovered", () => {
  it("counts a row with complete LOC", () => {
    expect(
      isDeliveryCoverageCovered({ ...COMPLETE_LOC, isCurrent: false })
    ).toBe(true);
  });

  it("counts a promoted row even with no LOC at all", () => {
    expect(
      isDeliveryCoverageCovered({
        additions: null,
        deletions: null,
        isCurrent: true,
      })
    ).toBe(true);
  });

  it("counts a promoted row with partial LOC", () => {
    expect(
      isDeliveryCoverageCovered({
        additions: 10,
        deletions: null,
        isCurrent: true,
      })
    ).toBe(true);
  });

  it("does NOT count a superseded row whose LOC never landed", () => {
    expect(
      isDeliveryCoverageCovered({
        additions: null,
        deletions: null,
        isCurrent: false,
      })
    ).toBe(false);
  });

  it("does NOT count a superseded row missing only one LOC field", () => {
    expect(
      isDeliveryCoverageCovered({
        additions: 10,
        deletions: null,
        isCurrent: false,
      })
    ).toBe(false);
  });
});
