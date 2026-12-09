import type { BranchMetricCostWindowFacts } from "./branch-cost-facts";

export type CostMetricWindow = {
  key: string;
  startAt: string | null;
  endAt: string;
};

export type CostSliceRow = {
  slice: number;
  spend: number | null;
  included: number;
  unusable: number;
};

export type CostSliceBoundaries = {
  boundaries: string[];
  unboundedBelow: boolean;
};

export const HOLDS_EVENTS_SLICE = -1;
export const UNPLACEABLE_SLICE = -2;

export function planCostSliceBoundaries(
  windows: readonly CostMetricWindow[]
): CostSliceBoundaries {
  const edges = new Set<string>();
  for (const window of windows) {
    if (window.startAt !== null) {
      edges.add(window.startAt);
    }
    edges.add(window.endAt);
  }
  return {
    boundaries: [...edges].sort(
      (left, right) => Date.parse(left) - Date.parse(right)
    ),
    unboundedBelow: windows.some((window) => window.startAt === null),
  };
}

export function foldCostWindow(
  window: CostMetricWindow,
  boundaries: readonly string[],
  rows: readonly CostSliceRow[]
): BranchMetricCostWindowFacts {
  const first =
    window.startAt === null ? 0 : boundaries.indexOf(window.startAt) + 1;
  const last = boundaries.indexOf(window.endAt);
  let spendUsd = 0;
  let included = 0;
  let unusable = 0;
  for (const row of rows) {
    if (row.slice === UNPLACEABLE_SLICE) {
      unusable += Number(row.unusable);
    } else if (row.slice >= first && row.slice <= last) {
      spendUsd += Number(row.spend ?? 0);
      included += Number(row.included);
      unusable += Number(row.unusable);
    }
  }
  return { spendUsd, included, unusable };
}

export function cohortHoldsCostEvents(rows: readonly CostSliceRow[]): boolean {
  return rows.some(
    (row) => row.slice === HOLDS_EVENTS_SLICE && Number(row.included) > 0
  );
}
