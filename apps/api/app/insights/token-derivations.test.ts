import { describe, expect, it } from "vitest";
import {
  cacheTokens,
  countedTokens,
  type TokenTotals,
  tokenDistributionBuckets,
} from "@/app/insights/token-derivations";

function chartPopulation(totals: TokenTotals): number {
  return tokenDistributionBuckets(totals).reduce(
    (sum, bucket) => sum + bucket.value,
    0
  );
}

const TOTALS: TokenTotals = {
  inputTokens: 431_000_000,
  outputTokens: 175_000_000,
  cacheReadTokens: 40_000_000_000,
  cacheWriteTokens: 1_500_000_000,
};

describe("token derivations (ISS-5004)", () => {
  it("counts input + output for the Tokens KPI and excludes cache", () => {
    expect(countedTokens(TOTALS)).toBe(606_000_000);
    expect(countedTokens(TOTALS)).toBeLessThan(chartPopulation(TOTALS));
  });

  it("sums cache read + write for the Cache saved KPI", () => {
    expect(cacheTokens(TOTALS)).toBe(41_500_000_000);
  });

  it("lets the chart's parts define its whole, so slices always sum to it", () => {
    expect(chartPopulation(TOTALS)).toBe(
      countedTokens(TOTALS) + cacheTokens(TOTALS)
    );
  });

  it("states the gap between the chart and the Tokens card rather than hiding it", () => {
    expect(chartPopulation(TOTALS)).toBe(
      countedTokens(TOTALS) + cacheTokens(TOTALS)
    );
    expect(chartPopulation(TOTALS) - countedTokens(TOTALS)).toBe(
      cacheTokens(TOTALS)
    );
  });

  it("keeps the four token classes and their labels stable", () => {
    expect(tokenDistributionBuckets(TOTALS)).toEqual([
      { key: "input", label: "Input", value: 431_000_000 },
      { key: "output", label: "Output", value: 175_000_000 },
      { key: "cache-read", label: "Cache read", value: 40_000_000_000 },
      { key: "cache-write", label: "Cache write", value: 1_500_000_000 },
    ]);
  });

  it("holds the invariants at an all-zero population", () => {
    const empty: TokenTotals = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    expect(countedTokens(empty)).toBe(0);
    expect(chartPopulation(empty)).toBe(0);
    expect(chartPopulation(empty)).toBe(
      countedTokens(empty) + cacheTokens(empty)
    );
  });

  it("holds the invariants when only cache was recorded", () => {
    const cacheOnly: TokenTotals = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 900,
      cacheWriteTokens: 100,
    };
    expect(countedTokens(cacheOnly)).toBe(0);
    expect(chartPopulation(cacheOnly)).toBe(1000);
    expect(chartPopulation(cacheOnly)).toBe(
      countedTokens(cacheOnly) + cacheTokens(cacheOnly)
    );
  });
});
