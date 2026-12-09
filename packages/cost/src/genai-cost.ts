import {
  calcPrice,
  findProvider,
  type PriceCalculationResult,
} from "@pydantic/genai-prices";

export const TokenCostNotPricedReason = {
  UnknownModel: "unknown_model",
  NoMatch: "no_match",
  ComputeError: "compute_error",
  InvalidCount: "invalid_count",
} as const;

export type TokenCostNotPricedReason =
  (typeof TokenCostNotPricedReason)[keyof typeof TokenCostNotPricedReason];

export type TokenCostInput = {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  timestamp?: Date;
};

export type TokenCostResult = {
  priced: boolean;
  provider: string | null;
  costUsd: number | null;
  inputCostUsd: number | null;
  outputCostUsd: number | null;
  cacheReadCostUsd: number | null;
  cacheWriteCostUsd: number | null;
  reason: TokenCostNotPricedReason | null;
};

type Counts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export function isValidTokenCount(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function areTokenCountsValid(input: TokenCostInput): boolean {
  return (
    isValidTokenCount(input.inputTokens) &&
    isValidTokenCount(input.outputTokens) &&
    isValidTokenCount(input.cacheReadTokens) &&
    isValidTokenCount(input.cacheWriteTokens)
  );
}

function notPriced(
  reason: TokenCostNotPricedReason,
  provider: string | null = null
): TokenCostResult {
  return {
    priced: false,
    provider,
    costUsd: null,
    inputCostUsd: null,
    outputCostUsd: null,
    cacheReadCostUsd: null,
    cacheWriteCostUsd: null,
    reason,
  };
}

function resolveProviderId(model: string): string | null {
  try {
    const provider = findProvider({ modelId: model });
    return provider ? provider.id : null;
  } catch {
    return null;
  }
}

export function buildUsage(counts: Counts): {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
} {
  return {
    input_tokens: counts.input + counts.cacheRead + counts.cacheWrite,
    output_tokens: counts.output,
    cache_read_tokens: counts.cacheRead,
    cache_write_tokens: counts.cacheWrite,
  };
}

type CacheCostSplit = {
  inputCostUsd: number;
  cacheReadCostUsd: number | null;
  cacheWriteCostUsd: number | null;
};

function isolateCacheCosts(
  fullResult: NonNullable<PriceCalculationResult>,
  counts: Counts,
  model: string,
  options: { timestamp: Date } | undefined
): CacheCostSplit {
  try {
    const costOf = (zeroed: Partial<Counts>): number => {
      const without = calcPrice(
        buildUsage({ ...counts, ...zeroed }),
        model,
        options
      );
      return without
        ? Math.max(0, fullResult.input_price - without.input_price)
        : 0;
    };
    const cacheReadCostUsd =
      counts.cacheRead > 0 ? costOf({ cacheRead: 0 }) : 0;
    const cacheWriteCostUsd =
      counts.cacheWrite > 0 ? costOf({ cacheWrite: 0 }) : 0;
    return {
      inputCostUsd: Math.max(
        0,
        fullResult.input_price - cacheReadCostUsd - cacheWriteCostUsd
      ),
      cacheReadCostUsd,
      cacheWriteCostUsd,
    };
  } catch {
    return {
      inputCostUsd: fullResult.input_price,
      cacheReadCostUsd: null,
      cacheWriteCostUsd: null,
    };
  }
}

export function computeTokenCost(input: TokenCostInput): TokenCostResult {
  const model = typeof input.model === "string" ? input.model : "";
  if (model.length === 0) {
    return notPriced(TokenCostNotPricedReason.UnknownModel);
  }

  const providerId = resolveProviderId(model);

  if (!areTokenCountsValid(input)) {
    return notPriced(TokenCostNotPricedReason.InvalidCount, providerId);
  }

  const counts: Counts = {
    input: input.inputTokens,
    output: input.outputTokens,
    cacheRead: input.cacheReadTokens,
    cacheWrite: input.cacheWriteTokens,
  };

  const usage = buildUsage(counts);
  const options =
    input.timestamp instanceof Date
      ? { timestamp: input.timestamp }
      : undefined;

  let result: PriceCalculationResult;
  try {
    result = calcPrice(usage, model, options);
  } catch {
    return notPriced(TokenCostNotPricedReason.ComputeError, providerId);
  }

  if (!result) {
    return notPriced(TokenCostNotPricedReason.NoMatch, providerId);
  }

  const cacheSplit = isolateCacheCosts(result, counts, model, options);

  return {
    priced: true,
    provider: result.provider?.id ?? providerId,
    costUsd: result.total_price,
    inputCostUsd: cacheSplit.inputCostUsd,
    outputCostUsd: result.output_price,
    cacheReadCostUsd: cacheSplit.cacheReadCostUsd,
    cacheWriteCostUsd: cacheSplit.cacheWriteCostUsd,
    reason: null,
  };
}

export function notPricedTokenCost(
  reason: TokenCostNotPricedReason,
  model: string
): TokenCostResult {
  return notPriced(reason, resolveProviderId(model));
}
