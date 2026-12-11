import {
  BranchMetricAvailability,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionCoverage,
} from "@repo/api/src/types/branch-phase-attribution";

type IncompleteCoverage = Extract<
  BranchPhaseAttributionCoverage,
  { reason: unknown }
>;

export function expectIncompleteCoverage(
  coverage: BranchPhaseAttributionCoverage
): IncompleteCoverage {
  if (coverage.completeness === BranchPhaseAttributionCompleteness.Complete) {
    throw new Error(
      "expected Partial or Unavailable coverage (which carry `reason`), got Complete"
    );
  }
  return coverage;
}

type PartialMetric<Value> = Extract<
  BranchMetricResult<Value>,
  { disclosure: unknown }
>;

export function expectPartialMetric<Value>(
  metric: BranchMetricResult<Value>
): PartialMetric<Value> {
  if (metric.state !== BranchMetricAvailability.Partial) {
    throw new Error(
      `expected a Partial metric (which carries \`disclosure\`), got ${metric.state}`
    );
  }
  return metric;
}

type PartialCoverage = Extract<
  BranchPhaseAttributionCoverage,
  { completeness: typeof BranchPhaseAttributionCompleteness.Partial }
>;

export function expectPartialCoverage(
  coverage: BranchPhaseAttributionCoverage
): PartialCoverage {
  if (coverage.completeness !== BranchPhaseAttributionCompleteness.Partial) {
    throw new Error(
      `expected Partial coverage (which carries \`subtotalUsd\`), got ${coverage.completeness}`
    );
  }
  return coverage;
}
