import type { BranchMetricCostFacts } from "@repo/lib/branches/branch-cost-facts";
import { resolveCanonicalBranchMetricWindows } from "@repo/lib/branches/branch-list-metric-projection";
import {
  branchMetricFactWindows,
  branchMetricWindowKey,
} from "@repo/lib/branches/branch-pull-request-metrics";
import {
  branchAnalyticsCohortWindow,
  branchAnalyticsCohortWindowSql,
} from "./branch-analytics-cohort-window";
import { branchMetricDenominatorIdsSql } from "./branch-candidate-read";
import { readCostMetricFacts } from "./branch-cost-window-metrics";
import { branchListQuerySchema } from "./branch-list-query";

export function readCohortCostFacts(
  organizationId: string,
  branchIds: readonly string[],
  query: { startDate?: Date; endDate?: Date },
  now: Date
): Promise<BranchMetricCostFacts> {
  const windows = branchMetricFactWindows(
    resolveCanonicalBranchMetricWindows({ ...query, now })
  );
  const cohortWindow = branchAnalyticsCohortWindow(query, now);
  return readCostMetricFacts(
    organizationId,
    branchIds,
    branchMetricDenominatorIdsSql(
      organizationId,
      branchListQuerySchema.parse({}),
      now,
      cohortWindow
        ? branchAnalyticsCohortWindowSql(cohortWindow, now)
        : undefined
    ),
    windows.map((window) => ({ key: branchMetricWindowKey(window), ...window }))
  );
}
