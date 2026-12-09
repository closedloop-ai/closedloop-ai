import {
  METERED_BILLING_MODES,
  SUBSCRIPTION_BILLING_MODES,
} from "@repo/api/src/types/billing-mode";
import { describe, expect, it } from "vitest";
import {
  type SessionCostGroupRow,
  type SessionCostSplit,
  splitSessionCost,
} from "./usage-cost-split";

const SUBSCRIPTION_MODE = [...SUBSCRIPTION_BILLING_MODES][0];
const METERED_MODE = [...METERED_BILLING_MODES][0];

function row(billingMode: string | null, cost: number): SessionCostGroupRow {
  return { billingMode, _sum: { estimatedCost: cost } };
}

describe("usage-cost-split — API vs subscription classification (FEA-3986/FEA-4295)", () => {
  it("classifies each row by its billingMode", () => {
    const split: SessionCostSplit = splitSessionCost([
      row(SUBSCRIPTION_MODE, 12),
      row(METERED_MODE, 3),
      row(null, 5),
    ]);

    expect(split.subscriptionEstimatedCost).toBe(12);
    expect(split.apiEstimatedCost).toBe(8);
  });

  it("keeps subscription-covered spend out of apiEstimatedCost", () => {
    const split = splitSessionCost([
      row(SUBSCRIPTION_MODE, 500),
      row(METERED_MODE, 42),
    ]);

    expect(split.apiEstimatedCost).toBe(42);
    expect(split.apiEstimatedCost).not.toBe(542);
  });

  it("returns a zeroed split for an empty snapshot", () => {
    const split = splitSessionCost([]);

    expect(split).toEqual({
      totalEstimatedCost: 0,
      subscriptionEstimatedCost: 0,
      apiEstimatedCost: 0,
      meteredEstimatedCost: 0,
      unknownEstimatedCost: 0,
    });
  });
});

describe("usage-cost-split — three-way metered/unknown split (ISS-4773)", () => {
  it("separates CONFIRMED metered spend from usage whose billing mode was never determined", () => {
    const split = splitSessionCost([
      row(SUBSCRIPTION_MODE, 2030),
      row(METERED_MODE, 42),
      row("unknown", 16_783),
      row(null, 5),
    ]);

    expect(split.meteredEstimatedCost).toBe(42);
    expect(split.unknownEstimatedCost).toBe(16_788);
    expect(split.subscriptionEstimatedCost).toBe(2030);
    expect(split.totalEstimatedCost).toBe(18_860);
  });

  it("keeps apiEstimatedCost equal to metered + unknown so no existing consumer moves", () => {
    const split = splitSessionCost([
      row(METERED_MODE, 42),
      row("unknown", 16_783),
      row(SUBSCRIPTION_MODE, 2030),
    ]);

    expect(split.apiEstimatedCost).toBe(
      split.meteredEstimatedCost + split.unknownEstimatedCost
    );
    expect(split.apiEstimatedCost).toBe(16_825);
  });

  it("treats an unrecognized future billingMode as unclassified, never as confirmed spend", () => {
    const split = splitSessionCost([row("some_future_mode", 99)]);

    expect(split.meteredEstimatedCost).toBe(0);
    expect(split.unknownEstimatedCost).toBe(99);
  });
});
