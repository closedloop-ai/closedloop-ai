import { locPerDollarCostMeasured } from "./loc-per-dollar.ts";

export type VersionSpendMember = {
  tokens: number | null | undefined;
  costUsd: number | null | undefined;
};

export type VersionSpend = {
  totalTokens: number | null;
  totalTokensPartial: boolean;
  estimatedCostUsd: number | null;
  estimatedCostPartial: boolean;
};

export const EMPTY_VERSION_SPEND: VersionSpend = {
  totalTokens: null,
  totalTokensPartial: false,
  estimatedCostUsd: null,
  estimatedCostPartial: false,
};

export function foldVersionSpend(
  members: Iterable<VersionSpendMember>
): VersionSpend {
  let tokens = 0;
  let tokensMeasured = 0;
  let cost = 0;
  let costMeasured = 0;
  let total = 0;
  for (const member of members) {
    total += 1;
    if (isMeasuredTokenCount(member.tokens)) {
      tokens += member.tokens;
      tokensMeasured += 1;
    }
    if (locPerDollarCostMeasured(member.costUsd)) {
      cost += member.costUsd;
      costMeasured += 1;
    }
  }
  return {
    totalTokens: tokensMeasured === 0 ? null : tokens,
    totalTokensPartial: tokensMeasured > 0 && tokensMeasured < total,
    estimatedCostUsd: costMeasured === 0 ? null : cost,
    estimatedCostPartial: costMeasured > 0 && costMeasured < total,
  };
}

function isMeasuredTokenCount(
  value: number | null | undefined
): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
