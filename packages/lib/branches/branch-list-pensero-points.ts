import {
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import { calculateDetailPenseroPointsPerDollar } from "./branch-detail-pensero-points";
import type { BranchListMetricInput } from "./branch-list-metrics";
import { complete, notApplicable, unavailable } from "./branch-metric-results";

export function canonicalPenseroPointsPerDollarResult(
  input: BranchListMetricInput,
  aiSpend?: BranchMetricResult<number>
): BranchMetricResult<number> | undefined {
  if (!input.penseroPoints) {
    return undefined;
  }
  if (input.cohortCoverageComplete === false) {
    return unavailable();
  }
  return calculateDetailPenseroPointsPerDollar(
    input.penseroPoints,
    aiSpend ? spendBasisResult(aiSpend) : canonicalCostBasisResult(input)
  );
}

function spendBasisResult(
  aiSpend: BranchMetricResult<number>
): BranchMetricResult<number> {
  if (aiSpend.value !== 0) {
    return aiSpend;
  }
  if (aiSpend.state === BranchMetricAvailability.Complete) {
    return notApplicable();
  }
  return aiSpend.state === BranchMetricAvailability.Partial
    ? unavailable()
    : aiSpend;
}

function canonicalCostBasisResult(
  input: BranchListMetricInput
): BranchMetricResult<number> {
  const cost = input.canonicalEstimatedCostUsd;
  if (!(typeof cost === "number" && Number.isFinite(cost) && cost >= 0)) {
    return unavailable();
  }
  return cost === 0 ? notApplicable() : complete(cost);
}
