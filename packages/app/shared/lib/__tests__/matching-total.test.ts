import { describe, expect, it } from "vitest";
import {
  MATCHING_TOTAL_CAPTION,
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  MatchingTotalPhase,
  matchingTotalCardFields,
  resolveMatchingTotal,
} from "../matching-total";

describe("resolveMatchingTotal (ISS-14609)", () => {
  it("states an exact total, including a confirmed zero", () => {
    expect(resolveMatchingTotal({ total: 1234 })).toEqual({
      phase: MatchingTotalPhase.Exact,
      total: 1234,
    });
    expect(resolveMatchingTotal({ total: 0 })).toEqual({
      phase: MatchingTotalPhase.Exact,
      total: 0,
    });
  });

  it("is pending while the read is in flight", () => {
    expect(resolveMatchingTotal({ pending: true, total: 12 })).toBe(
      MATCHING_TOTAL_PENDING
    );
  });

  it("lets a failed read outrank a pending one", () => {
    expect(
      resolveMatchingTotal({ failed: true, pending: true, total: 12 })
    ).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });

  it.each([
    ["an omitted field from an older producer", undefined],
    ["null", null],
    ["a negative count", -1],
    ["a fractional count", 2.5],
    ["a non-finite count", Number.POSITIVE_INFINITY],
    ["NaN", Number.NaN],
    ["a count past the safe-integer range", Number.MAX_SAFE_INTEGER + 1],
    ["a numeric string", "12"],
  ])("degrades %s to unavailable, never a number", (_label, total) => {
    expect(resolveMatchingTotal({ total })).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });
});

describe("matchingTotalCardFields", () => {
  it("formats an exact total under the shared caption", () => {
    expect(
      matchingTotalCardFields({ phase: MatchingTotalPhase.Exact, total: 1234 })
    ).toEqual({
      detail: MATCHING_TOTAL_CAPTION,
      loading: false,
      value: "1,234",
    });
  });

  it("states a zero as a value, not as the no-data slot", () => {
    expect(
      matchingTotalCardFields({ phase: MatchingTotalPhase.Exact, total: 0 })
        .value
    ).toBe("0");
  });

  it("withholds the value while pending and when unavailable", () => {
    expect(matchingTotalCardFields(MATCHING_TOTAL_PENDING)).toMatchObject({
      loading: true,
      value: null,
    });
    expect(matchingTotalCardFields(MATCHING_TOTAL_UNAVAILABLE)).toMatchObject({
      loading: false,
      value: null,
    });
  });
});
