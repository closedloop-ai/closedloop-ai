import type { SyncedAgentSessionTokenEvent } from "@repo/api/src/types/agent-session";
import {
  TokenCostBasis,
  type TokenCostLane,
} from "@repo/api/src/types/token-cost-provenance";
import { roundCost } from "./coercion";

export function toTokenEventCostEvidence(event: SyncedAgentSessionTokenEvent): {
  estimatedCost: number | null;
  costCompleteness: string | null;
  costCompletenessReason: string | null;
  subscriptionEquivalentCost: number | null;
  apiEstimatedCost: number | null;
} {
  const summary = event.costSummary;
  if (summary === undefined) {
    return {
      estimatedCost:
        event.estimatedCostUsd === undefined
          ? null
          : roundCost(event.estimatedCostUsd),
      costCompleteness: null,
      costCompletenessReason: null,
      subscriptionEquivalentCost: null,
      apiEstimatedCost: null,
    };
  }

  const lanes = "lanes" in summary ? summary.lanes : undefined;
  const estimatedCost =
    "subtotalUsd" in summary ? roundCost(summary.subtotalUsd) : null;
  const laneCosts = quantizeLaneCosts(lanes, estimatedCost);
  return {
    estimatedCost,
    costCompleteness: summary.completeness,
    costCompletenessReason: "reason" in summary ? summary.reason : null,
    subscriptionEquivalentCost: laneCosts.subscriptionEquivalent,
    apiEstimatedCost: laneCosts.apiEstimated,
  };
}

function quantizeLaneCosts(
  lanes: readonly TokenCostLane[] | undefined,
  estimatedCost: number | null
): {
  subscriptionEquivalent: number | null;
  apiEstimated: number | null;
} {
  if (!(lanes && estimatedCost !== null)) {
    return { subscriptionEquivalent: null, apiEstimated: null };
  }
  const byBasis = new Map<
    (typeof TokenCostBasis)[keyof typeof TokenCostBasis],
    number
  >();
  let assigned = 0;
  for (const [index, lane] of lanes.entries()) {
    const isLast = index === lanes.length - 1;
    const quantized = isLast
      ? roundCost(estimatedCost - assigned)
      : roundCost(lane.subtotalUsd);
    byBasis.set(lane.basis, quantized);
    assigned = roundCost(assigned + quantized);
  }
  return {
    subscriptionEquivalent:
      byBasis.get(TokenCostBasis.SubscriptionEquivalent) ?? null,
    apiEstimated: byBasis.get(TokenCostBasis.ApiEstimated) ?? null,
  };
}
