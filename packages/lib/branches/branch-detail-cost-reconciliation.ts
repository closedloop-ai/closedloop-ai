import { roundDisplayedCost } from "@repo/api/src/agent-session-filters";
import {
  BranchPhaseAttributionCompleteness,
  BranchPhaseAttributionCompletenessReason,
  type BranchPhaseAttributionResult,
} from "@repo/api/src/types/branch-phase-attribution";
import { hasCompleteBranchMetricEventCost } from "./branch-phase-cost-contributions";

export type ResolvedPhaseTotal = {
  totalUsd: number;
  totalComplete: boolean;
  rowsComplete: boolean;
  rowEvidenceComplete: boolean;
};

export function resolveDetailPhaseTotal(
  attribution: BranchPhaseAttributionResult,
  attributedCostUsd: number | null,
  rollupTotalUsd: number
): ResolvedPhaseTotal | null {
  if (attributedCostUsd === null) {
    return rollupTotalUsd === 0 ? settledZeroTotal(attribution) : null;
  }
  if (!(Number.isFinite(attributedCostUsd) && attributedCostUsd >= 0)) {
    return null;
  }
  if (attributedCostUsd === 0) {
    return rollupTotalUsd > 0 ? null : settledZeroTotal(attribution);
  }
  const rowEvidenceComplete = hasWholeRowEvidence(attribution);
  return {
    totalUsd: attributedCostUsd,
    totalComplete: true,
    rowEvidenceComplete,
    rowsComplete:
      rowEvidenceComplete &&
      roundDisplayedCost(rollupTotalUsd) ===
        roundDisplayedCost(attributedCostUsd),
  };
}

function hasWholeRowEvidence(
  attribution: BranchPhaseAttributionResult
): boolean {
  return (
    coverageClaimsWholeCost(attribution.coverage) &&
    attribution.segments.length > 0 &&
    hasCompleteBranchMetricEventCost(attribution)
  );
}

function settledZeroTotal(
  attribution: BranchPhaseAttributionResult
): ResolvedPhaseTotal {
  const settled =
    attribution.coverage.completeness ===
    BranchPhaseAttributionCompleteness.Complete;
  return {
    totalUsd: 0,
    totalComplete: settled,
    rowsComplete: settled,
    rowEvidenceComplete: settled,
  };
}

function coverageClaimsWholeCost(
  coverage: BranchPhaseAttributionResult["coverage"]
): boolean {
  if (coverage.completeness === BranchPhaseAttributionCompleteness.Complete) {
    return true;
  }
  return (
    coverage.completeness === BranchPhaseAttributionCompleteness.Partial &&
    coverage.reason ===
      BranchPhaseAttributionCompletenessReason.LifecycleIncomplete
  );
}
