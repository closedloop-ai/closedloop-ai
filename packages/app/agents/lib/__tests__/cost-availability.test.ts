import { SUBSCRIPTION_BILLING_MODES } from "@repo/api/src/types/billing-mode";
import { describe, expect, it } from "vitest";
import {
  CostAvailability,
  deriveCostAvailability,
  formatCostLabel,
  getCostTooltip,
} from "../cost-availability";

const SUBSCRIPTION_MODE_CASES = [...SUBSCRIPTION_BILLING_MODES];

describe("deriveCostAvailability", () => {
  it("returns Subscription when billingMode is a subscription tier and the session did work", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "pro",
        inputTokens: 5000,
        outputTokens: 1000,
      })
    ).toBe(CostAvailability.Subscription);
  });

  it("returns Subscription even when estimatedCost is positive", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 3.5,
        billingMode: "max_5x",
        inputTokens: 5000,
        outputTokens: 1000,
      })
    ).toBe(CostAvailability.Subscription);
  });

  it("returns Available when estimatedCost is positive and not subscription", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 1.25,
        billingMode: null,
        inputTokens: 10_000,
        outputTokens: 2000,
      })
    ).toBe(CostAvailability.Available);
  });

  it("returns Unavailable when cost is zero but tokens were consumed", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        inputTokens: 48_000,
        outputTokens: 12_000,
      })
    ).toBe(CostAvailability.Unavailable);
  });

  it("returns Unavailable when only cache tokens were consumed", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 5000,
      })
    ).toBe(CostAvailability.Unavailable);
  });

  it("returns NoUsage when cost is zero and no tokens were consumed", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        inputTokens: 0,
        outputTokens: 0,
      })
    ).toBe(CostAvailability.NoUsage);
  });

  it("returns NoUsage when all token fields are zero", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      })
    ).toBe(CostAvailability.NoUsage);
  });

  it("returns NoTokenUsage, not NoUsage, for an invocation-only session (ISS-5801)", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolUseCount: 0,
        componentInvocationCount: 2,
      })
    ).toBe(CostAvailability.NoTokenUsage);
  });

  it("treats undefined billingMode as non-subscription", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: undefined,
        inputTokens: 100,
        outputTokens: 50,
      })
    ).toBe(CostAvailability.Unavailable);
  });

  it("treats an unrecognized billingMode as non-subscription", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "some_future_mode",
        inputTokens: 100,
        outputTokens: 50,
      })
    ).toBe(CostAvailability.Unavailable);
  });

  it.each(SUBSCRIPTION_MODE_CASES)(
    "recognizes subscription mode when the session did work: %s",
    (mode) => {
      expect(
        deriveCostAvailability({
          estimatedCost: 0,
          billingMode: mode,
          inputTokens: 5000,
          outputTokens: 1000,
        })
      ).toBe(CostAvailability.Subscription);
    }
  );

  it.each(SUBSCRIPTION_MODE_CASES)(
    "returns NoUsage for a zero-usage subscription session (%s), not Subscription",
    (mode) => {
      expect(
        deriveCostAvailability({
          estimatedCost: 0,
          billingMode: mode,
          turns: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          toolUseCount: 0,
          model: null,
        })
      ).toBe(CostAvailability.NoUsage);
    }
  );

  it("returns Subscription for a subscription session that consumed only cache tokens", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "max_20x",
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 5000,
      })
    ).toBe(CostAvailability.Subscription);
  });

  it("returns Subscription for a subscription session with tool uses but no tokens", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "pro",
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 3,
      })
    ).toBe(CostAvailability.Subscription);
  });

  it("returns Subscription for a subscription session with at least one turn but no tokens", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "pro",
        turns: 2,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 0,
      })
    ).toBe(CostAvailability.Subscription);
  });

  it("returns NoUsage for a subscription session with only a resolved model (no turns/tokens/tools)", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: "pro",
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 0,
        model: "claude-opus-4",
      })
    ).toBe(CostAvailability.NoUsage);
  });

  it("returns NoUsage for a zero-usage unknown-billing session (unchanged)", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 0,
        model: null,
      })
    ).toBe(CostAvailability.NoUsage);
  });

  it("returns NoTokenUsage for an unknown-billing session with turns but no tokens", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 3,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 0,
      })
    ).toBe(CostAvailability.NoTokenUsage);
  });

  it("returns NoTokenUsage for an errored turn-one session with no tokens and a null model", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolUseCount: 0,
        model: null,
      })
    ).toBe(CostAvailability.NoTokenUsage);
  });

  it("still returns NoTokenUsage when a counter is missing from the payload", () => {
    const skewedPayload = {
      estimatedCost: 0,
      billingMode: null,
      turns: 1,
      outputTokens: 0,
      toolUseCount: 0,
      model: null,
    } as unknown as Parameters<typeof deriveCostAvailability>[0];

    expect(deriveCostAvailability(skewedPayload)).toBe(
      CostAvailability.NoTokenUsage
    );
  });

  it("returns NoTokenUsage for a tool-use-only session with no tokens", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 0,
        inputTokens: 0,
        outputTokens: 0,
        toolUseCount: 4,
      })
    ).toBe(CostAvailability.NoTokenUsage);
  });

  it("keeps Unavailable when a single token was consumed but nothing could be priced", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 1,
        inputTokens: 1,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolUseCount: 0,
        model: "some-unpriced-model",
      })
    ).toBe(CostAvailability.Unavailable);
  });

  it("treats omitted cache counters as no usage rather than unknown pricing", () => {
    expect(
      deriveCostAvailability({
        estimatedCost: 0,
        billingMode: null,
        turns: 2,
        inputTokens: 0,
        outputTokens: 0,
      })
    ).toBe(CostAvailability.NoTokenUsage);
  });
});

describe("formatCostLabel", () => {
  it("formats a dollar amount for Available", () => {
    expect(formatCostLabel(CostAvailability.Available, 4.25)).toBe("$4.25");
  });

  it("formats a dollar amount for Subscription", () => {
    expect(formatCostLabel(CostAvailability.Subscription, 3.5)).toBe("$3.50");
  });

  it("returns dash for Unavailable", () => {
    expect(formatCostLabel(CostAvailability.Unavailable, 0)).toBe("—");
  });

  it("returns dash for NoUsage", () => {
    expect(formatCostLabel(CostAvailability.NoUsage, 0)).toBe("—");
  });

  it("returns dash for NoTokenUsage, unchanged from the Unavailable it split from", () => {
    expect(formatCostLabel(CostAvailability.NoTokenUsage, 0)).toBe(
      formatCostLabel(CostAvailability.Unavailable, 0)
    );
    expect(formatCostLabel(CostAvailability.NoTokenUsage, 0)).toBe("—");
  });
});

describe("getCostTooltip", () => {
  it("returns pricing-miss tooltip for Unavailable", () => {
    expect(getCostTooltip(CostAvailability.Unavailable)).toBe(
      "No pricing data for this model"
    );
  });

  it("returns subscription tooltip for Subscription", () => {
    expect(getCostTooltip(CostAvailability.Subscription)).toBe(
      "Billed through your subscription"
    );
  });

  it("returns null for Available", () => {
    expect(getCostTooltip(CostAvailability.Available)).toBeNull();
  });

  it("returns null for NoUsage", () => {
    expect(getCostTooltip(CostAvailability.NoUsage)).toBeNull();
  });

  it("names missing usage, not missing model pricing, for NoTokenUsage", () => {
    expect(getCostTooltip(CostAvailability.NoTokenUsage)).toBe(
      "No token usage recorded to price"
    );
  });

  it("does not mention a model in the NoTokenUsage tooltip", () => {
    expect(getCostTooltip(CostAvailability.NoTokenUsage)).not.toContain(
      "model"
    );
  });

  it("resolves a defined entry for every availability member", () => {
    for (const availability of Object.values(CostAvailability)) {
      expect(getCostTooltip(availability)).not.toBeUndefined();
    }
  });
});

describe("deriveCostAvailability counter reads (ISS-9431)", () => {
  const COUNTERS = [
    "turns",
    "inputTokens",
    "outputTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "toolUseCount",
    "componentInvocationCount",
  ] as const;
  const BASES = [
    { estimatedCost: 0, billingMode: "api", inputTokens: 0, outputTokens: 0 },
    { estimatedCost: 0, billingMode: "pro", inputTokens: 0, outputTokens: 0 },
    { estimatedCost: 4.2, billingMode: "api", inputTokens: 0, outputTokens: 0 },
    {
      estimatedCost: 0,
      billingMode: "api",
      inputTokens: 0,
      outputTokens: 0,
      turns: 1,
    },
  ];

  it.each(COUNTERS)(
    "answers the same for %s at 1 as at any larger count",
    (counter) => {
      for (const base of BASES) {
        const atOne = deriveCostAvailability({ ...base, [counter]: 1 });
        for (const larger of [2, 999, 1_000_000]) {
          expect(deriveCostAvailability({ ...base, [counter]: larger })).toBe(
            atOne
          );
        }
      }
    }
  );
});
