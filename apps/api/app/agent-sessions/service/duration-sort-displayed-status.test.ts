import {
  DURATION_SORT_PARITY_CASES,
  type DurationSortParityCase,
  expectedDurationSortIds,
} from "@repo/api/src/session-duration-sort-parity.test-fixtures";
import { describe, expect, it } from "vitest";
import { resolveDisplayDurationMs } from "./session-display-sort";

const NOW = new Date("2026-08-14T12:00:00.000Z");

function displayedSpanOf(testCase: DurationSortParityCase): number | null {
  const sessionStartedAt = new Date(NOW.getTime() - testCase.startedBeforeMs);
  return resolveDisplayDurationMs(
    {
      sessionStartedAt,
      sessionEndedAt:
        testCase.endedAfterStartMs === null
          ? null
          : new Date(sessionStartedAt.getTime() + testCase.endedAfterStartMs),
      awaitingInputSince:
        testCase.awaitingInputSinceBeforeMs === null
          ? null
          : new Date(NOW.getTime() - testCase.awaitingInputSinceBeforeMs),
      lastActivityAt: new Date(NOW.getTime() - testCase.silentForMs),
      endsWithError: null,
      artifact: { status: testCase.rawStatus },
    },
    NOW.getTime()
  );
}

function tiebreakByIdDesc(a: { id: string }, b: { id: string }): number {
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? 1 : -1;
}

function sortedIds(dir: "asc" | "desc"): string[] {
  return DURATION_SORT_PARITY_CASES.map((testCase) => ({
    id: testCase.id,
    span: displayedSpanOf(testCase),
  }))
    .sort((a, b) => {
      if (a.span === b.span) {
        return tiebreakByIdDesc(a, b);
      }
      if (a.span === null || b.span === null) {
        return a.span === null ? 1 : -1;
      }
      return dir === "asc" ? a.span - b.span : b.span - a.span;
    })
    .map((row) => row.id);
}

describe("resolveDisplayDurationMs keys the DISPLAYED duration (ISS-6270)", () => {
  it("descending: no row whose Duration cell is BLANK outranks a measured span", () => {
    expect(sortedIds("desc")).toEqual(
      expectedDurationSortIds("desc", tiebreakByIdDesc)
    );
  });

  it("ascending: blanks still collect LAST (FEA-4330), they do not lead the page", () => {
    expect(sortedIds("asc")).toEqual(
      expectedDurationSortIds("asc", tiebreakByIdDesc)
    );
  });

  it("leads a Duration-descending page with the LONGEST displayed span", () => {
    const longest = DURATION_SORT_PARITY_CASES.reduce((best, current) => {
      const bestSpan = best.displayedSpanMs ?? -1;
      const currentSpan = current.displayedSpanMs ?? -1;
      if (currentSpan !== bestSpan) {
        return currentSpan > bestSpan ? current : best;
      }
      return tiebreakByIdDesc(current, best) < 0 ? current : best;
    });
    expect(sortedIds("desc")[0]).toBe(longest.id);
  });

  it("ISS-10364: the once-stale-folded row no longer collects with the blanks — it now outranks a genuinely blank row", () => {
    const order = sortedIds("desc");
    const stalePosition = order.indexOf("d-stale-40h");
    const blankPosition = order.indexOf("d-terminal-no-end");
    expect(stalePosition).toBeLessThan(blankPosition);
  });
});
