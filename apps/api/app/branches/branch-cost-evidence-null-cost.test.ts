import type { BranchCostEvidenceContribution } from "@repo/api/src/types/branch-usage";
import { BranchCostCompletenessReason } from "@repo/api/src/types/branch-usage";
import { describe, expect, it } from "vitest";
import {
  applyCloudLifetimeCoverage,
  type CloudLifetimeSession,
} from "./branch-cost-evidence";

function session(
  estimatedCost: CloudLifetimeSession["estimatedCost"]
): CloudLifetimeSession {
  return {
    artifactId: "a-1",
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost,
    inputTokens: 10,
    outputTokens: 5,
  };
}

describe("applyCloudLifetimeCoverage with an unknown lifetime cost", () => {
  it("reports the session as pricing-incomplete rather than throwing", () => {
    const contributions: BranchCostEvidenceContribution[] = [];

    expect(() =>
      applyCloudLifetimeCoverage([session(null)], [], contributions)
    ).not.toThrow();

    expect(contributions).toHaveLength(1);
    expect(contributions[0].coverageIncomplete).toBe(true);
    expect(contributions[0].reason).toBe(
      BranchCostCompletenessReason.PricingIncomplete
    );
  });

  it("still reports a CORRUPT lifetime cost as malformed", () => {
    const contributions: BranchCostEvidenceContribution[] = [];
    applyCloudLifetimeCoverage([session(-1)], [], contributions);

    expect(contributions).toHaveLength(1);
    expect(contributions[0].coverageIncomplete).toBe(true);
    expect(contributions[0].reason).toBe(
      BranchCostCompletenessReason.Malformed
    );
  });

  it("does not invent a $0.00 fallback for an unknown cost", () => {
    const contributions: BranchCostEvidenceContribution[] = [];
    applyCloudLifetimeCoverage([session(null)], [], contributions);

    expect(contributions[0].fallbackSubtotalUsd).toBeUndefined();
  });

  it("still carries a KNOWN lifetime cost as a fallback subtotal", () => {
    const contributions: BranchCostEvidenceContribution[] = [];
    applyCloudLifetimeCoverage([session(7.5)], [], contributions);

    expect(contributions).toHaveLength(1);
    expect(contributions[0].fallbackSubtotalUsd).toBe(7.5);
  });
});
