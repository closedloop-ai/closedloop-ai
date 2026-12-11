import { ONE_LABEL_PER_METRIC_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  CANONICAL_METRIC_ALIAS_LABEL,
  CANONICAL_METRIC_LABEL,
  CanonicalMetric,
} from "@repo/api/src/types/canonical-metric-vocabulary";
import { describe, expect, it } from "vitest";

describe("ISS-10667 the canonical vocabulary", () => {
  it("spells the dollar figure in sentence case", () => {
    expect(CANONICAL_METRIC_LABEL[CanonicalMetric.TotalEstimatedCost]).toBe(
      "Total estimated cost"
    );
  });

  it("spells the token total in sentence case", () => {
    expect(CANONICAL_METRIC_LABEL[CanonicalMetric.TotalTokens]).toBe(
      "Total tokens"
    );
  });

  it("leads the ratio with its basis", () => {
    expect(CANONICAL_METRIC_LABEL[CanonicalMetric.MergedLocPerDollar]).toBe(
      "Merged LOC per $"
    );
    expect(CANONICAL_METRIC_LABEL[CanonicalMetric.PushedLocPerDollar]).toBe(
      "Pushed LOC per $"
    );
  });

  it("governs these metrics and no others", () => {
    expect([...Object.values(CanonicalMetric)].sort()).toEqual([
      "merged_loc_per_dollar",
      "pushed_loc_per_dollar",
      "total_estimated_cost",
      "total_tokens",
    ]);
  });

  it("authorizes one short form per governed metric and no other spelling", () => {
    expect(
      [...new Set(Object.values(CANONICAL_METRIC_ALIAS_LABEL))].sort()
    ).toEqual(["Cost", "LOC per $", "Tokens"]);
  });

  it("gives both ratio bases the same short form", () => {
    expect(
      CANONICAL_METRIC_ALIAS_LABEL[CanonicalMetric.MergedLocPerDollar]
    ).toBe(CANONICAL_METRIC_ALIAS_LABEL[CanonicalMetric.PushedLocPerDollar]);
  });

  it("keeps each alias shorter than the phrase it stands in for", () => {
    for (const metric of Object.values(CanonicalMetric)) {
      expect(CANONICAL_METRIC_ALIAS_LABEL[metric].length).toBeLessThan(
        CANONICAL_METRIC_LABEL[metric].length
      );
    }
  });

  it("pins the one flag key the vocabulary is gated by", () => {
    expect(ONE_LABEL_PER_METRIC_FLAG_KEY).toBe("one-label-per-metric");
  });
});
