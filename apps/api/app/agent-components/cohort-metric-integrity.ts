import { log } from "@repo/observability/log";

export const CohortMetricScope = {
  Cohort: "cohort",
  Baseline: "baseline",
} as const;
export type CohortMetricScope =
  (typeof CohortMetricScope)[keyof typeof CohortMetricScope];

export const CORRUPT_COHORT_METRIC_EVENT =
  "agent_components_cohort_corrupt_metric_value";

export type CorruptCohortMetricCounts = {
  negativeCostRows: number | null;
  minimumCostUsd: number | null;
  negativeLocRows: number | null;
  rowCount: number;
};

export function reportCorruptCohortMetric(
  organizationId: string,
  scope: CohortMetricScope,
  counts: CorruptCohortMetricCounts
): void {
  if (!hasCorruptCohortMetric(counts)) {
    return;
  }
  log.error(CORRUPT_COHORT_METRIC_EVENT, {
    organizationId,
    scope,
    ...counts,
  });
}

export function hasNegativeLoc(row: {
  linesAdded: number | null;
  linesRemoved: number | null;
}): boolean {
  return (row.linesAdded ?? 0) < 0 || (row.linesRemoved ?? 0) < 0;
}

function hasCorruptCohortMetric(counts: CorruptCohortMetricCounts): boolean {
  return (
    (counts.negativeCostRows ?? 0) > 0 ||
    (counts.negativeLocRows ?? 0) > 0 ||
    (counts.minimumCostUsd !== null && counts.minimumCostUsd < 0)
  );
}

export const COHORT_BASELINE_OVER_BIND_CEILING_EVENT =
  "agent_components_cohort_baseline_over_bind_ceiling";

export function reportBaselineOverBindCeiling(
  organizationId: string,
  counts: { cohortSize: number; bindParameters: number; ceiling: number }
): void {
  log.error(COHORT_BASELINE_OVER_BIND_CEILING_EVENT, {
    organizationId,
    ...counts,
  });
}
