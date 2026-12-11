export const LocPerDollarCoverageState = {
  Complete: "complete",
  Missing: "missing",
  Stale: "stale",
  MigrationPending: "migration_pending",
  Failed: "failed",
  CostBasisExcluded: "cost_basis_excluded",
} as const;
export type LocPerDollarCoverageState =
  (typeof LocPerDollarCoverageState)[keyof typeof LocPerDollarCoverageState];

export type LocPerDollarCoverage = {
  state: LocPerDollarCoverageState;
  numeratorSessionCount: number;
  denominatorSessionCount: number;
  excludedSessionCount: number;
  costBasisCoveredUsd: number;
  costBasisExcludedUsd: number;
};
