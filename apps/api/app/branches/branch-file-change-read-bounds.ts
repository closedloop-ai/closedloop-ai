export const BRANCH_FILE_CHANGE_READ_BOUNDS = {
  branchAnalytics: 500,
} as const;

export function narrowestReadBound(
  bounds: Readonly<Record<string, number>>
): number {
  const rowCounts = Object.values(bounds);
  if (rowCounts.length === 0) {
    throw new Error(
      "Branch file-change bounds cannot be empty; a cap with no consumer to bound it is not bounded at all."
    );
  }
  return Math.min(...rowCounts);
}

export const NARROWEST_BRANCH_FILE_CHANGE_READ_BOUND = narrowestReadBound(
  BRANCH_FILE_CHANGE_READ_BOUNDS
);

export function branchFileChangePersistenceCap(
  providerFileLimit: number
): number {
  if (!Number.isSafeInteger(providerFileLimit) || providerFileLimit < 1) {
    throw new Error(
      `Branch file-change persistence cap must be a positive safe integer; received ${providerFileLimit}.`
    );
  }
  if (providerFileLimit > NARROWEST_BRANCH_FILE_CHANGE_READ_BOUND) {
    throw new Error(
      `Branch file-change persistence cap ${providerFileLimit} exceeds the strictest completeness bound (${NARROWEST_BRANCH_FILE_CHANGE_READ_BOUND} rows). Raise every bound in BRANCH_FILE_CHANGE_READ_BOUNDS before raising the cap, or a complete cache will read as truncated.`
    );
  }
  return providerFileLimit;
}
