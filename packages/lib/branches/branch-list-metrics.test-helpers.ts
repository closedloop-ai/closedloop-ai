import { costFactsFromContributions } from "./branch-cost-facts-from-contributions";
import {
  type BranchListMetricInput,
  calculateBranchListMetrics,
} from "./branch-list-metrics";
import type { AdjacentBranchMetricWindows } from "./branch-metric-windows";
import { branchMetricFactWindows } from "./branch-pull-request-metrics";

export function calculateMetricsWithSpendFacts(
  input: BranchListMetricInput,
  windows: AdjacentBranchMetricWindows
) {
  return calculateBranchListMetrics(
    {
      ...input,
      aiSpendFacts: costFactsFromContributions(
        input.costContributions,
        branchMetricFactWindows(windows)
      ),
    },
    windows
  );
}
