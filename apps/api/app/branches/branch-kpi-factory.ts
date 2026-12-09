import {
  type BranchKpi,
  BranchKpiState,
  NO_BRANCH_KPI_BASELINE,
} from "@repo/api/src/types/branch";

export function branchKpi(
  value: number | null,
  state: BranchKpiState = value === null
    ? BranchKpiState.Unavailable
    : BranchKpiState.Available
): BranchKpi {
  return {
    value,
    state,
    ...NO_BRANCH_KPI_BASELINE,
  };
}
