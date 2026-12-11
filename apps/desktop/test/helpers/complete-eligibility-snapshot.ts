import type * as EligibilityModule from "../../src/main/branch/shared-branches-default-eligibility.js";

type Module = typeof EligibilityModule;

export function withCompleteEligibility(original: Module): Module {
  return {
    ...original,
    resolveBranchProductEligibilitySnapshot: (rows) => ({
      ...original.resolveBranchProductEligibilitySnapshot(rows),
      authoritative: true,
      coverageComplete: true,
      pullRequestCoverageComplete: true,
      diagnostic: undefined,
    }),
  };
}
