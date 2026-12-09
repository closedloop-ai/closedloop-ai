import {
  costFilterIncludesUnknown,
  matchesCostBucket,
  matchesUnknownCost,
  type SessionSubstantiveCounts,
  sessionCostIsNumeric,
} from "@repo/api/src/agent-session-filters";

const COST_NORMALIZATION_DECIMALS = 6;
const COST_NORMALIZATION_FACTOR = 10 ** COST_NORMALIZATION_DECIMALS;

export function matchesLocalCostBucketFilter(
  rawSummedCost: number,
  billingMode: string | null,
  substantiveCounts: SessionSubstantiveCounts,
  costBuckets: readonly string[]
): boolean {
  const availabilitySignals = {
    estimatedCost: rawSummedCost,
    billingMode,
    ...substantiveCounts,
  };
  if (
    costFilterIncludesUnknown(costBuckets) &&
    matchesUnknownCost(availabilitySignals)
  ) {
    return true;
  }
  if (!sessionCostIsNumeric(availabilitySignals)) {
    return false;
  }
  const normalizedCost =
    Math.round(rawSummedCost * COST_NORMALIZATION_FACTOR) /
    COST_NORMALIZATION_FACTOR;
  return costBuckets.some((bucketId) =>
    matchesCostBucket(normalizedCost, bucketId)
  );
}
