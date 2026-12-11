import { describe, expect, it } from "vitest";
import {
  LocPerDollarBasis,
  resolveLocPerDollarCostBasis,
} from "./loc-per-dollar-basis";
import type { SessionCostSplit } from "./usage-cost-split";

function costSplit(
  overrides: Partial<SessionCostSplit> = {}
): SessionCostSplit {
  return {
    totalEstimatedCost: 100,
    subscriptionEstimatedCost: 40,
    apiEstimatedCost: 60,
    meteredEstimatedCost: 55,
    unknownEstimatedCost: 5,
    ...overrides,
  };
}

describe("resolveLocPerDollarCostBasis (ISS-9906 docstring guard)", () => {
  it("excludes NOTHING, which is what makes CostBasisExcluded unreachable", () => {
    for (const split of [
      costSplit(),
      costSplit({ subscriptionEstimatedCost: 100, apiEstimatedCost: 0 }),
      costSplit({ subscriptionEstimatedCost: 0, apiEstimatedCost: 100 }),
      costSplit({ totalEstimatedCost: 0, apiEstimatedCost: 0 }),
      costSplit({
        subscriptionEstimatedCost: 0,
        meteredEstimatedCost: 0,
        apiEstimatedCost: 100,
        unknownEstimatedCost: 100,
      }),
    ]) {
      expect(resolveLocPerDollarCostBasis(split).excludedUsd).toBe(0);
    }
  });

  it("divides by the TOTAL, so the basis narrows nothing (ISS-6526)", () => {
    const basis = resolveLocPerDollarCostBasis(
      costSplit({ totalEstimatedCost: 137.5 })
    );

    expect(basis.basis).toBe(LocPerDollarBasis.Total);
    expect(basis.costUsd).toBe(137.5);
  });
});
