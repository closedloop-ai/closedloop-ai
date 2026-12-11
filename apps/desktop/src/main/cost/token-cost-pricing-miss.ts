import {
  coerceObservedAt,
  computeTokenCost,
  type EstimateTokenCostInput,
  type TokenCostNotPricedReason,
} from "../../shared/token-cost.js";
import { Observability } from "../telemetry/observability.js";
import type { TokenCostPricingMissSurface } from "../telemetry/telemetry-protocol.js";

export function reportTokenCostPricingMiss(
  input: EstimateTokenCostInput,
  surface: TokenCostPricingMissSurface,
  sessionId?: string
): void {
  Observability.tokenCostPricingMiss({
    model: input.model ?? "",
    surface,
    sessionId,
    resolveReason: () => resolveNotPricedReason(input),
  });
}

function resolveNotPricedReason(
  input: EstimateTokenCostInput
): TokenCostNotPricedReason {
  const timestamp = coerceObservedAt(input.observedAt);
  const result = computeTokenCost({
    model: input.model ?? "",
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    cacheReadTokens: input.cacheReadTokens ?? 0,
    cacheWriteTokens: input.cacheWriteTokens ?? 0,
    ...(timestamp ? { timestamp } : {}),
  });
  return result.reason ?? "no_match";
}
