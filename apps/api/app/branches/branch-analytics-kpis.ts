import {
  type BranchAnalytics,
  BranchKpiState,
  BranchStatus,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import type { BranchListMetricBundle } from "@repo/api/src/types/branch-metrics";
import type { GitHubPRState } from "@repo/api/src/types/github";
import { median } from "@repo/api/src/utils/math";
import { canonicalSpendKpis } from "@repo/lib/branches/branch-canonical-spend-kpis";
import {
  derivePrLifecycle,
  PrLifecycle,
  type PrLifecycleCounts,
} from "@repo/lib/branches/branch-lifecycle-count";
import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import { branchKpi } from "./branch-kpi-factory";

export type BranchAnalyticsMetrics = {
  id: string;
  status: BranchStatus;
  multiPrWarning: boolean;
  prState: GitHubPRState | null;
  mergedAt: Date | null;
  additions: number | null;
  deletions: number | null;
  prSize: number | null;
};

export function buildBranchAnalytics({
  metrics,
}: {
  metrics: BranchAnalyticsMetrics[];
}): BranchAnalytics {
  const branchCount = metrics.length;
  setAppSpanAttributes({
    "branches.analytics.kpi_fold.branch_count": branchCount,
  });
  const prMetrics = summarizePrMetrics(metrics);
  const prLifecycleCounts = prMetrics.singlePrLifecycleCounts;
  const decidedCount = prLifecycleCounts.merged + prLifecycleCounts.closed;
  const mergedPrCount = prLifecycleCounts.merged;
  const medianPrSizes = prMetrics.singlePrSizes;
  return {
    viewerScope: BranchViewerScope.Organization,
    medianPrSize: branchKpi(median(medianPrSizes)),
    mergeRate: branchKpi(
      decidedCount === 0 ? null : (mergedPrCount / decidedCount) * 100
    ),
    medianTimeToMergeMs: branchKpi(null, BranchKpiState.Gated),
    activePrCount: branchKpi(branchCount > 0 ? prMetrics.activePrCount : null),
    mergedCount: branchKpi(branchCount > 0 ? mergedPrCount : null),
    leadTimeForChangeMs: branchKpi(null, BranchKpiState.Gated),
    locPerDollar: branchKpi(null),
    totalSpendUsd: branchKpi(null),
    activeBranchCount: branchKpi(
      branchCount > 0
        ? metrics.filter(
            (metric) =>
              metric.status !== BranchStatus.Merged &&
              metric.status !== BranchStatus.Closed
          ).length
        : null
    ),
    buildVsReworkSplit: {
      buildPct: null,
      reworkPct: null,
      state: BranchKpiState.Unavailable,
    },
  };
}

function summarizePrMetrics(metrics: readonly BranchAnalyticsMetrics[]): {
  activePrCount: number;
  singlePrLifecycleCounts: PrLifecycleCounts;
  singlePrSizes: number[];
} {
  const singlePrLifecycleCounts: PrLifecycleCounts = {
    active: 0,
    merged: 0,
    closed: 0,
  };
  const singlePrSizes: number[] = [];
  let activePrCount = 0;
  for (const metric of metrics) {
    const lifecycle = derivePrLifecycle(metric);
    if (lifecycle === PrLifecycle.Active) {
      activePrCount += 1;
    }
    if (metric.multiPrWarning) {
      continue;
    }
    if (lifecycle !== null) {
      singlePrLifecycleCounts[lifecycle] += 1;
    }
    if (metric.prSize !== null) {
      singlePrSizes.push(metric.prSize);
    }
  }
  return { activePrCount, singlePrLifecycleCounts, singlePrSizes };
}

export function withCanonicalSpendKpis(
  analytics: BranchAnalytics,
  canonicalMetrics: BranchListMetricBundle
): BranchAnalytics {
  return { ...analytics, ...canonicalSpendKpis(canonicalMetrics) };
}
