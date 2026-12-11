import { describe, expect, it } from "vitest";
import {
  EMPTY_VERSION_SPEND,
  foldVersionSpend,
  type VersionSpendMember,
} from "./version-spend.ts";

function member(
  tokens: number | null | undefined,
  costUsd: number | null | undefined
): VersionSpendMember {
  return { tokens, costUsd };
}

describe("foldVersionSpend (ISS-10467)", () => {
  it("sums both terms over a fully covered session set", () => {
    expect(
      foldVersionSpend([member(1000, 1.5), member(250, 2.25)])
    ).toStrictEqual({
      totalTokens: 1250,
      totalTokensPartial: false,
      estimatedCostUsd: 3.75,
      estimatedCostPartial: false,
    });
  });

  it("reports NOTHING MEASURED as null, never as a zero total", () => {
    expect(foldVersionSpend([])).toStrictEqual(EMPTY_VERSION_SPEND);
    expect(
      foldVersionSpend([member(null, null), member(null, null)])
    ).toStrictEqual(EMPTY_VERSION_SPEND);
  });

  it("keeps a MEASURED zero as the measurement it is", () => {
    expect(foldVersionSpend([member(0, 0)])).toStrictEqual({
      totalTokens: 0,
      totalTokensPartial: false,
      estimatedCostUsd: 0,
      estimatedCostPartial: false,
    });
  });

  it("publishes a partially covered sum AND marks it a floor", () => {
    const spend = foldVersionSpend([member(1000, 4), member(null, null)]);
    expect(spend.totalTokens).toBe(1000);
    expect(spend.estimatedCostUsd).toBe(4);
    expect(spend.totalTokensPartial).toBe(true);
    expect(spend.estimatedCostPartial).toBe(true);
  });

  it("marks only the term that is actually short", () => {
    const spend = foldVersionSpend([member(1000, 4), member(null, 6)]);

    expect(spend.estimatedCostUsd).toBe(10);
    expect(spend.estimatedCostPartial).toBe(false);
    expect(spend.totalTokens).toBe(1000);
    expect(spend.totalTokensPartial).toBe(true);
  });

  it("refuses the whole impossible set rather than folding it to a number", () => {
    const spend = foldVersionSpend([
      member(Number.NaN, Number.POSITIVE_INFINITY),
      member(-5, -1),
      member(700, 3),
    ]);

    expect(spend.totalTokens).toBe(700);
    expect(spend.estimatedCostUsd).toBe(3);
    expect(spend.totalTokensPartial).toBe(true);
    expect(spend.estimatedCostPartial).toBe(true);
  });

  it("treats an omitted term the same as an explicit null", () => {
    expect(foldVersionSpend([member(undefined, undefined)])).toStrictEqual(
      EMPTY_VERSION_SPEND
    );
  });
});
