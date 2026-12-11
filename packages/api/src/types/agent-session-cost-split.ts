import type { InWindowEstimatedCostFields } from "./session-cost-aggregate.ts";

export type AgentSessionCostSplitFields = {
  totalEstimatedCost: number;

  subscriptionEstimatedCost: number;

  apiEstimatedCost: number;

  meteredEstimatedCost?: number;

  unknownEstimatedCost?: number;
};

/**
 * Every cost field `AgentSessionUsageSummary` carries: the split above, plus
 * ISS-14615's in-window spend for the Estimated session cost card.
 */
export type AgentSessionUsageCostFields = AgentSessionCostSplitFields &
  InWindowEstimatedCostFields;
