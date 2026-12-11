import type { AgentSessionCostSplitFields } from "@repo/api/src/types/agent-session-cost-split";
import type { SharedAgentSessionUsageSummary } from "../src/shared/shared-agent-sessions-contract.js";

export const COST_EPSILON = 1e-9;

export function sortBy<T>(rows: readonly T[], select: (row: T) => string): T[] {
  return [...rows].sort((left, right) =>
    select(left).localeCompare(select(right))
  );
}

export function roundCost(value: number): number {
  return Math.round(value / COST_EPSILON) * COST_EPSILON;
}

export function roundOptionalCost(
  value: number | undefined
): number | undefined {
  return value === undefined ? undefined : roundCost(value);
}

export const COST_SPLIT_FIELDS: Record<
  keyof AgentSessionCostSplitFields,
  true
> = {
  totalEstimatedCost: true,
  subscriptionEstimatedCost: true,
  apiEstimatedCost: true,
  meteredEstimatedCost: true,
  unknownEstimatedCost: true,
};

export function normalizeUsage(summary: SharedAgentSessionUsageSummary) {
  return {
    ...summary,
    totalEstimatedCost: roundCost(summary.totalEstimatedCost),
    subscriptionEstimatedCost: roundCost(summary.subscriptionEstimatedCost),
    apiEstimatedCost: roundCost(summary.apiEstimatedCost),
    meteredEstimatedCost: roundOptionalCost(summary.meteredEstimatedCost),
    unknownEstimatedCost: roundOptionalCost(summary.unknownEstimatedCost),
    byModel:
      summary.byModel === undefined
        ? undefined
        : sortBy(summary.byModel, (row) => row.model).map((row) => ({
            ...row,
            estimatedCost: roundCost(row.estimatedCost),
          })),
    byHarness: sortBy(summary.byHarness, (row) => row.harness).map((row) => ({
      ...row,
      estimatedCost: roundCost(row.estimatedCost),
    })),
  };
}
