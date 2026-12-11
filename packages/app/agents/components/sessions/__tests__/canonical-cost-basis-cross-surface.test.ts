import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import {
  BranchMetricAvailability,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import {
  type BranchListMetricInput,
  calculateBranchListMetrics,
} from "@repo/lib/branches/branch-list-metrics";
import { buildAdjacentBranchMetricWindows } from "@repo/lib/branches/branch-metric-windows";
import { BranchPublicationLocSource } from "@repo/lib/branches/branch-publication-loc";
import { describe, expect, it } from "vitest";
import { resolveCostCardPresentation } from "../cost-card-presentation";

const NOW = new Date("2026-08-18T12:00:00.000Z");
const CURRENT = "2026-08-17T12:00:00.000Z";
const PUBLISHED_LINES = 100;

const SUBSCRIPTION_COST = 15;
const METERED_COST = 7;
const UNKNOWN_COST = 3;
const API_COST = METERED_COST + UNKNOWN_COST;
const TOTAL_COST = SUBSCRIPTION_COST + METERED_COST + UNKNOWN_COST;

describe("ISS-9956 one dollar basis across Branches and Sessions", () => {
  it("headlines the subscription-inclusive total on the Sessions card", () => {
    const presentation = resolveCostCardPresentation(settledUsage());

    expect(presentation.cost).toBe(25);
    expect(presentation.label).toBe("Cost");
    expect(presentation.cost).not.toBe(API_COST);
  });

  it("divides on Branches exactly the figure Sessions headlines", () => {
    const presentation = resolveCostCardPresentation(settledUsage());
    expect(presentation.cost).not.toBeUndefined();

    const bundle = calculateBranchListMetrics(
      branchInput(presentation.cost as number),
      buildAdjacentBranchMetricWindows(BranchMetricPeriod.SevenDays, NOW)
    );

    expect(bundle.canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 4,
    });

    const ratio = bundle.canonicalLocPerDollar?.current.value as number;
    expect(PUBLISHED_LINES / ratio).toBe(presentation.cost);
  });
});

function settledUsage(): AgentSessionUsageSummary {
  return {
    totalSessions: 4,
    totalInputTokens: 1000,
    totalOutputTokens: 1000,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: TOTAL_COST,
    subscriptionEstimatedCost: SUBSCRIPTION_COST,
    apiEstimatedCost: API_COST,
    meteredEstimatedCost: METERED_COST,
    unknownEstimatedCost: UNKNOWN_COST,
  } as AgentSessionUsageSummary;
}

function branchInput(canonicalEstimatedCostUsd: number): BranchListMetricInput {
  return {
    cohortSize: 1,
    cohortCoverageComplete: true,
    lastActiveEvents: [{ sourceEventId: "activity", occurredAt: CURRENT }],
    lastActiveCoverageComplete: true,
    statusSnapshots: [
      { branchId: "branch-a", currentActive: true, priorActive: true },
    ],
    locContributions: [
      {
        sourceEventId: "push-a",
        changeIdentity: "change-a",
        branchId: "branch-a",
        occurredAt: CURRENT,
        additions: PUBLISHED_LINES,
        deletions: 0,
        source: BranchPublicationLocSource.SuccessfulPush,
      },
    ],
    locCoverageComplete: true,
    locCompleteBranchIds: ["branch-a"],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [],
    costCompleteBranchIds: ["branch-a"],
    canonicalEstimatedCostUsd,
  };
}
