import type { BillingMode } from "../../shared/billing-mode.js";
import { estimateTokenCost } from "../../shared/token-cost.js";
import { resolveBillingMode } from "../cost/billing-mode-detector.js";
import { reportTokenCostPricingMiss } from "../cost/token-cost-pricing-miss.js";
import type { SessionRow, TokenUsageRow } from "./agent-session-read-model.js";

export function resolveStoredTokenUsageCostUsd(
  tokenUsage: TokenUsageRow
): number | undefined {
  return tokenUsage.cost_usd_estimated == null
    ? undefined
    : Number(tokenUsage.cost_usd_estimated);
}

export function resolveTokenUsageCostUsd(
  tokenUsage: TokenUsageRow
): number | undefined {
  const storedCostUsd = resolveStoredTokenUsageCostUsd(tokenUsage);
  if (storedCostUsd !== undefined) {
    return storedCostUsd;
  }
  const costInput = {
    model: tokenUsage.model,
    inputTokens: tokenUsage.input_tokens,
    outputTokens: tokenUsage.output_tokens,
    cacheReadTokens: tokenUsage.cache_read_tokens,
    cacheWriteTokens: tokenUsage.cache_write_tokens,
    ...(tokenUsage.cache_write_1h_tokens == null
      ? {}
      : { cacheWrite1hTokens: Number(tokenUsage.cache_write_1h_tokens) }),
    observedAt: tokenUsage.created_at,
  };
  const estimate = estimateTokenCost(costInput);
  if (!estimate) {
    reportTokenCostPricingMiss(
      costInput,
      "sync_resolver",
      tokenUsage.session_id
    );
    return undefined;
  }
  return estimate.costUsd;
}

export function resolveBillingModeForRow(
  row: Pick<SessionRow, "billing_mode" | "harness"> & { model?: string | null }
): BillingMode {
  return resolveBillingMode({
    billingMode: row.billing_mode,
    harness: row.harness,
    model: row.model ?? null,
  });
}
