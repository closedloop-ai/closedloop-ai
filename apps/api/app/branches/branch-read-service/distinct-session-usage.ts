import {
  isMeteredBillingMode,
  isSubscriptionBillingMode,
} from "@repo/api/src/types/billing-mode";
import type { SessionUsage, UsageTotals } from "./session-usage-window";

export function sumDistinctSessionUsage(
  usageByBranch: Map<string, SessionUsage>
): DistinctUsageTotals {
  const totals: DistinctUsageTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0,
    subscriptionEstimatedCostUsd: 0,
    apiEstimatedCostUsd: 0,
  };
  const seen = new Set<string>();
  for (const usage of usageByBranch.values()) {
    for (const session of usage.sessions) {
      if (seen.has(session.sessionId)) {
        continue;
      }
      seen.add(session.sessionId);
      totals.inputTokens += session.inputTokens;
      totals.outputTokens += session.outputTokens;
      totals.cacheReadTokens += session.cacheReadTokens;
      totals.cacheWriteTokens += session.cacheWriteTokens;
      const cost = session.estimatedCostUsd ?? 0;
      totals.estimatedCostUsd += cost;
      const billingMode = usage.sessionBillingModeById.get(session.sessionId);
      if (isSubscriptionBillingMode(billingMode)) {
        totals.subscriptionEstimatedCostUsd += cost;
      } else if (isMeteredBillingMode(billingMode)) {
        totals.apiEstimatedCostUsd += cost;
      }
    }
  }
  return totals;
}

export function distinctSessionCostMap(
  usageByBranch: Map<string, SessionUsage>
): Record<string, number> {
  const costBySession: Record<string, number> = {};
  for (const usage of usageByBranch.values()) {
    for (const session of usage.sessions) {
      if (!Object.hasOwn(costBySession, session.sessionId)) {
        costBySession[session.sessionId] = session.estimatedCostUsd ?? 0;
      }
    }
  }
  return costBySession;
}

export type DistinctUsageTotals = UsageTotals & {
  subscriptionEstimatedCostUsd: number;
  apiEstimatedCostUsd: number;
};
