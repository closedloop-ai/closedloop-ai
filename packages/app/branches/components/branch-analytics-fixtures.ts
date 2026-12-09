// gardener-support: test and story data, not shipped
import type { BranchAnalytics, BranchKpi } from "@repo/api/src/types/branch";
import { BranchKpiState, BranchViewerScope } from "@repo/api/src/types/branch";
import {
  type BranchListMetricBundle,
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";

export function kpi(state: BranchKpiState, value: number | null): BranchKpi {
  return { value, state, baseline30d: null, deltaPct: null };
}

export function makeBranchAnalytics(
  overrides: Partial<BranchAnalytics> = {}
): BranchAnalytics {
  return {
    viewerScope: BranchViewerScope.Self,
    medianPrSize: kpi(BranchKpiState.Unavailable, null),
    mergeRate: kpi(BranchKpiState.Unavailable, null),
    medianTimeToMergeMs: kpi(BranchKpiState.Gated, null),
    activePrCount: kpi(BranchKpiState.Gated, null),
    mergedCount: kpi(BranchKpiState.Gated, null),
    leadTimeForChangeMs: kpi(BranchKpiState.Gated, null),
    locPerDollar: kpi(BranchKpiState.Unavailable, null),
    totalSpendUsd: kpi(BranchKpiState.Unavailable, null),
    activeBranchCount: kpi(BranchKpiState.Unavailable, null),
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
    ...overrides,
  };
}

export function makeBranchListMetrics(
  overrides: Partial<BranchListMetricBundle> = {}
): BranchListMetricBundle {
  const unavailable = {
    current: {
      state: BranchMetricAvailability.Unavailable,
      value: null,
    },
  } as const;
  return {
    period: BranchMetricPeriod.ThirtyDays,
    label: BranchMetricComparisonLabel.MonthOverMonth,
    window: {
      startAt: "2026-07-06T00:00:00.000Z",
      endAt: "2026-08-05T00:00:00.000Z",
    },
    cohortSize: 0,
    lastActiveAt: {
      state: BranchMetricAvailability.Unavailable,
      value: null,
    },
    activeBranches: unavailable,
    locPerDollar: unavailable,
    medianPrSize: unavailable,
    aiSpendUsd: unavailable,
    mergeRatePct: unavailable,
    ...overrides,
  };
}
