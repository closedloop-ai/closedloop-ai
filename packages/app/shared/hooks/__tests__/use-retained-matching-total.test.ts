import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  type MatchingTotal,
  MatchingTotalPhase,
} from "../../lib/matching-total";
import { useRetainedMatchingTotal } from "../use-retained-matching-total";

const EXACT: MatchingTotal = { phase: MatchingTotalPhase.Exact, total: 87 };

function renderRetained(initial: { key: string; total: MatchingTotal }) {
  return renderHook(({ key, total }) => useRetainedMatchingTotal(key, total), {
    initialProps: initial,
  });
}

describe("useRetainedMatchingTotal (ISS-14609)", () => {
  it("keeps the total while a read under the same population is pending", () => {
    const { result, rerender } = renderRetained({ key: "a", total: EXACT });
    rerender({ key: "a", total: MATCHING_TOTAL_PENDING });
    expect(result.current).toEqual(EXACT);
  });

  it("recounts when the population key changes", () => {
    const { result, rerender } = renderRetained({ key: "a", total: EXACT });
    rerender({ key: "b", total: MATCHING_TOTAL_PENDING });
    expect(result.current).toBe(MATCHING_TOTAL_PENDING);
  });

  it("never masks an unavailable total with a retained number", () => {
    const { result, rerender } = renderRetained({ key: "a", total: EXACT });
    rerender({ key: "a", total: MATCHING_TOTAL_UNAVAILABLE });
    expect(result.current).toBe(MATCHING_TOTAL_UNAVAILABLE);
  });

  it("does not resurrect a stale total after the population moved back", () => {
    const { result, rerender } = renderRetained({ key: "a", total: EXACT });
    rerender({
      key: "b",
      total: { phase: MatchingTotalPhase.Exact, total: 3 },
    });
    rerender({ key: "a", total: MATCHING_TOTAL_PENDING });
    expect(result.current).toBe(MATCHING_TOTAL_PENDING);
  });
});
