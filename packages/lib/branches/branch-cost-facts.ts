export type BranchMetricCostWindowFacts = {
  spendUsd: number;
  included: number;
  unusable: number;
};

export type BranchMetricCostFacts = {
  cohortHoldsEvents: boolean;
  windows: ReadonlyMap<string, BranchMetricCostWindowFacts>;
};
