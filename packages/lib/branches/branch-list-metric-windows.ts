import type { BranchMetricWindow } from "@repo/api/src/types/branch-metrics";
import { buildBranchMetricSeriesWindows } from "./branch-metric-series";
import type { AdjacentBranchMetricWindows } from "./branch-metric-windows";

export function branchListMetricWindowPlan(
  windows: AdjacentBranchMetricWindows
) {
  return {
    ...windows,
    buckets: buildBranchMetricSeriesWindows(windows.current),
  };
}

export function branchListMetricWindowEdges(
  windows: AdjacentBranchMetricWindows
): string[] {
  return Object.values(branchListMetricWindowPlan(windows))
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter(isBranchMetricWindow)
    .flatMap((window) => [window.startAt, window.endAt])
    .filter((edge): edge is string => typeof edge === "string");
}

function isBranchMetricWindow(value: unknown): value is BranchMetricWindow {
  return (
    typeof value === "object" &&
    value !== null &&
    "startAt" in value &&
    "endAt" in value
  );
}
