import type { SharedAgentSessionLocCost } from "../session/session-loc-cost.js";

export type SessionLocCostSource = {
  loadSessionLocCosts(
    ids: readonly string[]
  ): Promise<{ sessionId: string; locCost: SharedAgentSessionLocCost }[]>;
};
