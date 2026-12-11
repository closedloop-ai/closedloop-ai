import {
  type BranchAnalytics,
  type BranchKpi,
  BranchKpiState,
  type BranchRow,
  BranchStatus,
  BranchViewerScope,
  NO_BRANCH_KPI_BASELINE,
} from "@repo/api/src/types/branch";
import { median } from "@repo/api/src/utils/math";
import { countPrLifecycle } from "@repo/lib/branches/branch-lifecycle-count";
import { isLocEnriched } from "@repo/lib/branches/loc-per-dollar";

function available(value: number): BranchKpi {
  return {
    value,
    state: BranchKpiState.Available,
    ...NO_BRANCH_KPI_BASELINE,
  };
}

function gated(): BranchKpi {
  return {
    value: null,
    state: BranchKpiState.Gated,
    ...NO_BRANCH_KPI_BASELINE,
  };
}

function unavailable(): BranchKpi {
  return {
    value: null,
    state: BranchKpiState.Unavailable,
    ...NO_BRANCH_KPI_BASELINE,
  };
}

export function isLocEnrichedRow(
  row: BranchRow
): row is BranchRow & { additions: number; deletions: number } {
  return isLocEnriched(row);
}

export function projectBranchAnalytics(items: BranchRow[]): BranchAnalytics {
  const decided = items.filter(
    (row) =>
      (row.prState === "MERGED" || row.prState === "CLOSED") &&
      !row.multiPrWarning
  );
  const merged = items.filter(
    (row) => row.prState === "MERGED" && !row.multiPrWarning
  );
  const mergeRate =
    decided.length > 0
      ? available((merged.length / decided.length) * 100)
      : unavailable();

  const sizes = items
    .filter(
      (row): row is BranchRow & { additions: number; deletions: number } =>
        row.status === BranchStatus.Merged &&
        !row.multiPrWarning &&
        isLocEnrichedRow(row)
    )
    .map((row) => row.additions + row.deletions);
  const medianPrSize =
    sizes.length > 0 ? available(median(sizes) ?? 0) : unavailable();

  const activeBranchCount =
    items.length > 0
      ? available(
          items.filter(
            (row) =>
              row.status !== BranchStatus.Merged &&
              row.status !== BranchStatus.Closed
          ).length
        )
      : unavailable();

  const prLifecycleCounts = countPrLifecycle(
    items.map((row) => ({ prState: row.prState, mergedAt: null }))
  );

  const activePrCount =
    items.length > 0 ? available(prLifecycleCounts.active) : unavailable();
  const mergedCount =
    items.length > 0 ? available(merged.length) : unavailable();

  return {
    viewerScope: BranchViewerScope.Self,
    medianPrSize,
    mergeRate,
    medianTimeToMergeMs: gated(),
    activePrCount,
    mergedCount,
    leadTimeForChangeMs: gated(),
    locPerDollar: unavailable(),
    totalSpendUsd: unavailable(),
    activeBranchCount,
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
  };
}

export function sessionBranchCount(
  branchCounts: ReadonlyMap<string, number>,
  sessionId: string
): number {
  return Math.max(1, branchCounts.get(sessionId) ?? 1);
}
