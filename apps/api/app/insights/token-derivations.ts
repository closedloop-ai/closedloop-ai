import type { CategoryBucket } from "@closedloop-ai/loops-api/insights";

export type TokenTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export function countedTokens(totals: TokenTotals): number {
  return totals.inputTokens + totals.outputTokens;
}

export function cacheTokens(totals: TokenTotals): number {
  return totals.cacheReadTokens + totals.cacheWriteTokens;
}

export function tokenDistributionBuckets(
  totals: TokenTotals
): CategoryBucket[] {
  return [
    { key: "input", label: "Input", value: totals.inputTokens },
    { key: "output", label: "Output", value: totals.outputTokens },
    { key: "cache-read", label: "Cache read", value: totals.cacheReadTokens },
    {
      key: "cache-write",
      label: "Cache write",
      value: totals.cacheWriteTokens,
    },
  ];
}
