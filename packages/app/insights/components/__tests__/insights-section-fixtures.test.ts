import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import type { CategoryBucket } from "@repo/api/src/types/insights";
import { InsightsSection } from "@repo/api/src/types/insights";
import { describe, expect, it } from "vitest";
import { getTile } from "../../lib/tile-catalog";
import {
  makeAgentsSections,
  spendByOutcomeFixture,
} from "../insights-section-fixtures";

const COST_BY_MODEL_TILE_ID = "chart:modelBreakdown";
const SPEND_BY_OUTCOME_TILE_ID = "chart:spendByOutcome";

const USD_PRECISION = 2;

function total(buckets: CategoryBucket[]): number {
  return buckets.reduce((sum, bucket) => sum + bucket.value, 0);
}

describe("insights section fixtures", () => {
  it("keeps both spend groupings on one metric in one section", () => {
    const byModel = getTile(COST_BY_MODEL_TILE_ID);
    const byOutcome = getTile(SPEND_BY_OUTCOME_TILE_ID);

    expect(byModel).toBeDefined();
    expect(byOutcome).toBeDefined();
    expect(byOutcome?.metricKey).toBe(byModel?.metricKey);
    expect(byOutcome?.section).toBe(byModel?.section);
    expect(byOutcome?.section).toBe(InsightsSection.Agents);
  });

  it("re-slices the same dollars across both spend groupings", () => {
    const agents = makeAgentsSections(spendByOutcomeFixture)[
      InsightsSection.Agents
    ];
    const byOutcome = agents?.charts.spendByOutcome;

    expect(byOutcome).toBeDefined();
    expect(total(agents?.charts.modelBreakdown ?? [])).toBeGreaterThan(0);
    expect(total(byOutcome ?? [])).toBeCloseTo(
      total(agents?.charts.modelBreakdown ?? []),
      USD_PRECISION
    );
  });

  it("passes the exported outcome fixture through unchanged", () => {
    const agents = makeAgentsSections(spendByOutcomeFixture)[
      InsightsSection.Agents
    ];

    expect(agents?.charts.spendByOutcome).toEqual(spendByOutcomeFixture);
    expect(spendByOutcomeFixture.map((bucket) => bucket.key)).toContain(
      SpendOutcome.Unknown
    );
  });
});
