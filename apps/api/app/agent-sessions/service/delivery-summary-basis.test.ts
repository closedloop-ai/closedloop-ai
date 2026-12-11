import type { NormalizedPr } from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import { NormalizedPrState } from "@repo/api/src/insights/delivery-kpis/normalized-rows";
import { describe, expect, it } from "vitest";
import { computeDeliveryMetricsFromPrs } from "@/lib/agent-session-delivery-metrics";
import { toDeliverySummaryFields } from "./delivery-metrics";
import { LocPerDollarBasis } from "./loc-per-dollar-basis";

const ADDITIONS = 700;
const DELETIONS = 300;

const TOTAL_COST_USD = 250;

const EXPECTED_LOC_PER_DOLLAR = 4;

const MERGED_AT = Date.parse("2026-07-15T00:00:00.000Z");

const COST_BASIS = {
  basis: LocPerDollarBasis.Total,
  costUsd: TOTAL_COST_USD,
  excludedUsd: 0,
};

function mergedPr(): NormalizedPr {
  return {
    state: NormalizedPrState.Merged,
    createdAt: MERGED_AT,
    mergedAt: MERGED_AT,
    closedAt: null,
    additions: ADDITIONS,
    deletions: DELETIONS,
    enriched: true,
    observedAt: MERGED_AT,
  };
}

function publish(costUsd: number | null) {
  return toDeliverySummaryFields(
    computeDeliveryMetricsFromPrs([mergedPr()], costUsd, null),
    { ...COST_BASIS, costUsd: costUsd ?? 0 }
  );
}

describe("ISS-9848 — mergedLocPerDollarBasis names the ratio actually published", () => {
  it("pairs the merged-gross-lines numerator with the basis that claims it", () => {
    const fields = publish(TOTAL_COST_USD);

    expect(fields.mergedLocPerDollar).toBe(EXPECTED_LOC_PER_DOLLAR);
    expect(fields.mergedLocPerDollarBasis).toBe("merged_lines_over_total_cost");
  });

  it("still states the basis when the ratio itself is null", () => {
    const fields = publish(null);

    expect(fields.mergedLocPerDollar).toBeNull();
    expect(fields.mergedLocPerDollarBasis).toBe("merged_lines_over_total_cost");
  });

  it("never serializes the basis as null", () => {
    const wire = JSON.parse(JSON.stringify(publish(TOTAL_COST_USD)));

    expect(wire.mergedLocPerDollarBasis).toBe("merged_lines_over_total_cost");
    expect(Object.hasOwn(wire, "mergedLocPerDollarBasis")).toBe(true);
  });
});
