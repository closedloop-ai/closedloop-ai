import {
  areTokenCountsValid,
  computeTokenCost,
  isValidTokenCount,
  TokenCostNotPricedReason as NotPricedReason,
  notPricedTokenCost,
  type TokenCostInput,
  type TokenCostNotPricedReason,
  type TokenCostResult,
} from "./genai-cost";

export const WEB_SEARCH_COST_PER_REQUEST_USD = 0.01;

export const CACHE_WRITE_5M_MULTIPLIER = 1.25;
export const CACHE_WRITE_1H_MULTIPLIER = 2.0;
export const CACHE_WRITE_1H_PREMIUM_OVER_5M =
  (CACHE_WRITE_1H_MULTIPLIER - CACHE_WRITE_5M_MULTIPLIER) /
  CACHE_WRITE_5M_MULTIPLIER;

const OPUS_46_FAST_TIER = {
  input: 30,
  output: 150,
  cacheWrite: 37.5,
  cacheRead: 3,
} as const;

const UNKNOWN_MODEL_FALLBACK_TIER = {
  input: 5,
  output: 25,
  cacheWrite: 6.25,
  cacheRead: 0.5,
} as const;

const OPUS_46_PATTERN = /opus-4[.\-_]?6/i;

export function isOpus46(model: string): boolean {
  return OPUS_46_PATTERN.test(model);
}

export type HarnessCostInput = TokenCostInput & {
  webSearchRequests?: number;
  fast?: boolean;
  cacheWrite1hTokens?: number;
};

export type HarnessCostResult = TokenCostResult & {
  webSearchCostUsd: number;
  fastModeApplied: boolean;
  cacheWriteTtlPremiumUsd: number;
  unknownModelFallbackApplied: boolean;
};

function areHarnessAuxCountsValid(input: HarnessCostInput): boolean {
  const oneHour = input.cacheWrite1hTokens ?? 0;
  return (
    isValidTokenCount(input.webSearchRequests ?? 0) &&
    isValidTokenCount(oneHour) &&
    oneHour <= input.cacheWriteTokens
  );
}

type Tier = {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
};

function tierTokenCost(
  input: TokenCostInput,
  tier: Tier
): {
  costUsd: number;
  inputCostUsd: number;
  outputCostUsd: number;
  cacheReadCostUsd: number;
  cacheWriteCostUsd: number;
} {
  const inputCostUsd = (input.inputTokens / 1e6) * tier.input;
  const outputCostUsd = (input.outputTokens / 1e6) * tier.output;
  const cacheReadCostUsd = (input.cacheReadTokens / 1e6) * tier.cacheRead;
  const cacheWriteCostUsd = (input.cacheWriteTokens / 1e6) * tier.cacheWrite;
  return {
    inputCostUsd,
    outputCostUsd,
    cacheReadCostUsd,
    cacheWriteCostUsd,
    costUsd:
      inputCostUsd + outputCostUsd + cacheReadCostUsd + cacheWriteCostUsd,
  };
}

function cacheWriteTtlPremium(
  cacheWriteCostUsd: number | null,
  cacheWriteTokens: number,
  cacheWrite1hTokens: number | undefined
): number {
  const oneHour = cacheWrite1hTokens ?? 0;
  if (
    cacheWriteCostUsd === null ||
    !Number.isFinite(cacheWriteCostUsd) ||
    cacheWriteCostUsd <= 0 ||
    cacheWriteTokens <= 0 ||
    oneHour <= 0
  ) {
    return 0;
  }
  const perTokenFiveMinuteCost = cacheWriteCostUsd / cacheWriteTokens;
  return oneHour * perTokenFiveMinuteCost * CACHE_WRITE_1H_PREMIUM_OVER_5M;
}

function isUnknownModelFallbackReason(
  reason: TokenCostNotPricedReason | null
): boolean {
  return reason === NotPricedReason.NoMatch;
}

function pricedFromTier(
  input: HarnessCostInput,
  tier: Tier,
  provenance: {
    provider: string | null;
    webSearchCostUsd: number;
    fastModeApplied: boolean;
    unknownModelFallbackApplied: boolean;
  }
): HarnessCostResult {
  const cost = tierTokenCost(input, tier);
  const cacheWriteTtlPremiumUsd = cacheWriteTtlPremium(
    cost.cacheWriteCostUsd,
    input.cacheWriteTokens,
    input.cacheWrite1hTokens
  );
  return {
    priced: true,
    provider: provenance.provider,
    costUsd:
      cost.costUsd + provenance.webSearchCostUsd + cacheWriteTtlPremiumUsd,
    inputCostUsd: cost.inputCostUsd,
    outputCostUsd: cost.outputCostUsd,
    cacheReadCostUsd: cost.cacheReadCostUsd,
    cacheWriteCostUsd: cost.cacheWriteCostUsd + cacheWriteTtlPremiumUsd,
    reason: null,
    webSearchCostUsd: provenance.webSearchCostUsd,
    fastModeApplied: provenance.fastModeApplied,
    cacheWriteTtlPremiumUsd,
    unknownModelFallbackApplied: provenance.unknownModelFallbackApplied,
  };
}

export function computeHarnessCost(input: HarnessCostInput): HarnessCostResult {
  const webSearchRequests = input.webSearchRequests ?? 0;
  const webSearchCostUsd = isValidTokenCount(webSearchRequests)
    ? webSearchRequests * WEB_SEARCH_COST_PER_REQUEST_USD
    : 0;

  if (!areHarnessAuxCountsValid(input)) {
    return {
      ...notPricedTokenCost(NotPricedReason.InvalidCount, input.model),
      webSearchCostUsd,
      fastModeApplied: false,
      cacheWriteTtlPremiumUsd: 0,
      unknownModelFallbackApplied: false,
    };
  }

  const countsValid = areTokenCountsValid(input);

  const applyFast = input.fast === true && isOpus46(input.model) && countsValid;
  if (applyFast) {
    return pricedFromTier(input, OPUS_46_FAST_TIER, {
      provider: "anthropic",
      webSearchCostUsd,
      fastModeApplied: true,
      unknownModelFallbackApplied: false,
    });
  }

  const base = computeTokenCost(input);

  if (!base.priced || base.costUsd === null) {
    if (countsValid && isUnknownModelFallbackReason(base.reason)) {
      return pricedFromTier(input, UNKNOWN_MODEL_FALLBACK_TIER, {
        provider: base.provider,
        webSearchCostUsd,
        fastModeApplied: false,
        unknownModelFallbackApplied: true,
      });
    }
    return {
      ...base,
      webSearchCostUsd,
      fastModeApplied: false,
      cacheWriteTtlPremiumUsd: 0,
      unknownModelFallbackApplied: false,
    };
  }

  const cacheWriteTtlPremiumUsd = cacheWriteTtlPremium(
    base.cacheWriteCostUsd,
    input.cacheWriteTokens,
    input.cacheWrite1hTokens
  );
  return {
    ...base,
    costUsd: base.costUsd + webSearchCostUsd + cacheWriteTtlPremiumUsd,
    cacheWriteCostUsd:
      base.cacheWriteCostUsd === null
        ? base.cacheWriteCostUsd
        : base.cacheWriteCostUsd + cacheWriteTtlPremiumUsd,
    webSearchCostUsd,
    fastModeApplied: false,
    cacheWriteTtlPremiumUsd,
    unknownModelFallbackApplied: false,
  };
}
