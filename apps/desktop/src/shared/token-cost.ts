// biome-ignore-all lint/performance/noBarrelFile: intentional SSOT re-export shim — preserves the `apps/desktop/src/shared/token-cost.ts` import path (and the parity test) while the engine lives in @repo/cost/genai-cost (FEA-1718 / Q-F).
import { computeHarnessCost } from "@repo/cost/harness-cost-parity";

export {
  buildUsage,
  computeTokenCost,
  type TokenCostInput,
  TokenCostNotPricedReason,
  type TokenCostResult,
} from "@repo/cost/genai-cost";

export type EstimateTokenCostInput = {
  model: string | null | undefined;
  inputTokens: number | null | undefined;
  outputTokens: number | null | undefined;
  cacheReadTokens: number | null | undefined;
  cacheWriteTokens: number | null | undefined;
  cacheWrite1hTokens?: number | null | undefined;
  observedAt?: Date | string | null | undefined;
};

export type EstimateTokenCostResult = {
  costUsd: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
  cacheWriteTtlPremiumUsd: number;
  unknownModelFallbackApplied: boolean;
};

export function estimateTokenCost(
  input: EstimateTokenCostInput
): EstimateTokenCostResult | undefined {
  const observedAt = coerceObservedAt(input.observedAt);
  const result = computeHarnessCost({
    model: input.model ?? "",
    inputTokens: input.inputTokens ?? 0,
    outputTokens: input.outputTokens ?? 0,
    cacheReadTokens: input.cacheReadTokens ?? 0,
    cacheWriteTokens: input.cacheWriteTokens ?? 0,
    ...(input.cacheWrite1hTokens == null
      ? {}
      : { cacheWrite1hTokens: input.cacheWrite1hTokens }),
    ...(observedAt ? { timestamp: observedAt } : {}),
  });
  if (!result.priced || result.costUsd == null) {
    return undefined;
  }
  return {
    costUsd: result.costUsd,
    inputCostUsd: result.inputCostUsd ?? 0,
    outputCostUsd: result.outputCostUsd ?? 0,
    cacheReadCostUsd: result.cacheReadCostUsd ?? 0,
    cacheWriteCostUsd: result.cacheWriteCostUsd ?? 0,
    cacheWriteTtlPremiumUsd: result.cacheWriteTtlPremiumUsd,
    unknownModelFallbackApplied: result.unknownModelFallbackApplied,
  };
}

export function coerceObservedAt(
  observedAt: Date | string | null | undefined
): Date | undefined {
  if (observedAt instanceof Date) {
    return Number.isNaN(observedAt.getTime()) ? undefined : observedAt;
  }
  if (typeof observedAt !== "string" || observedAt.length === 0) {
    return undefined;
  }
  const parsed = new Date(observedAt);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}
