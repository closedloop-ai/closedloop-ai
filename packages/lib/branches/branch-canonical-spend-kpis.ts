import {
  type BranchKpi,
  BranchKpiState,
  NO_BRANCH_KPI_BASELINE,
} from "@repo/api/src/types/branch";
import type { BranchListMetricBundle } from "@repo/api/src/types/branch-metrics";
import { reportableSpendUsd } from "./spend-kpi";

export function canonicalSpendKpis(
  metrics: Pick<BranchListMetricBundle, "aiSpendUsd" | "locPerDollar">
): { totalSpendUsd: BranchKpi; locPerDollar: BranchKpi } {
  return {
    totalSpendUsd: kpi(
      reportableSpendUsd(metrics.aiSpendUsd.current.value ?? 0)
    ),
    locPerDollar: kpi(metrics.locPerDollar.current.value),
  };
}

function kpi(value: number | null): BranchKpi {
  return {
    value,
    state:
      value === null ? BranchKpiState.Unavailable : BranchKpiState.Available,
    ...NO_BRANCH_KPI_BASELINE,
  };
}
