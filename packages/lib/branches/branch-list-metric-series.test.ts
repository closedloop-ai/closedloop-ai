import { BranchMetricPeriod } from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import type { BranchListMetricInput } from "./branch-list-metrics";
import { calculateMetricsWithSpendFacts as calculateBranchListMetrics } from "./branch-list-metrics.test-helpers";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";

const NOW = new Date("2026-08-08T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function at(daysBack: number): string {
  return new Date(NOW.getTime() - daysBack * DAY_MS + 60_000).toISOString();
}

function sevenDayWindows() {
  return buildAdjacentBranchMetricWindows(BranchMetricPeriod.SevenDays, NOW);
}

function input(): BranchListMetricInput {
  return {
    cohortSize: 1,
    lastActiveEvents: [],
    lastActiveCoverageComplete: true,
    statusSnapshots: [
      { branchId: "a", currentActive: true, priorActive: true },
    ],
    locContributions: [],
    locCompleteBranchIds: ["a"],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [],
    costCompleteBranchIds: ["a"],
  };
}

function cost(sourceEventId: string, occurredAt: string, costUsd: number) {
  return {
    sourceEventId,
    branchId: "a",
    sessionId: `session-${sourceEventId}`,
    occurredAt,
    costUsd,
    qualifyingBranchCount: 1,
  };
}

function pullRequest(identity: string, mergedAt: string, size: number) {
  return {
    identity,
    branchId: "a",
    additions: size,
    deletions: 0,
    mergedAt,
    closedAt: null,
  };
}

describe("Branch list metric series (ISS-10363)", () => {
  it("places each day's spend in its own bucket, oldest first", () => {
    const spend = input();
    spend.costContributions = [
      cost("old", at(6), 10),
      cost("mid", at(3), 20),
      cost("new", at(1), 30),
    ];
    const result = calculateBranchListMetrics(spend, sevenDayWindows());

    expect(result.aiSpendUsd.series).toEqual([0, 10, 0, 0, 20, 0, 30]);
    expect(result.aiSpendUsd.current.value).toBe(60);
  });

  it("carries the series on a window with no comparison to draw", () => {
    const spend = input();
    spend.costContributions = [cost("old", at(6), 10), cost("new", at(1), 30)];
    const windows = sevenDayWindows();
    const result = calculateBranchListMetrics(spend, {
      ...windows,
      prior: null,
    });
    expect(result.aiSpendUsd.comparison).toBeUndefined();
    expect(result.aiSpendUsd.series).toEqual([0, 10, 0, 0, 0, 0, 30]);
  });

  it("omits the series on the all-time range, which cannot be cut", () => {
    const spend = input();
    spend.costContributions = [cost("old", at(6), 10), cost("new", at(1), 30)];
    const result = calculateBranchListMetrics(
      spend,
      buildAdjacentBranchMetricWindows(BranchMetricPeriod.All, NOW)
    );
    expect(result.aiSpendUsd.current.value).toBe(40);
    expect(result.aiSpendUsd.series).toBeUndefined();
  });

  it("omits the series on the boundary-snapshot and single-denominator metrics", () => {
    const spend = input();
    spend.costContributions = [cost("old", at(6), 10), cost("new", at(1), 30)];
    const result = calculateBranchListMetrics(spend, sevenDayWindows());
    expect(result.activeBranches.series).toBeUndefined();
    expect(result.canonicalLocPerDollar?.series).toBeUndefined();
  });

  it("omits a series holding exactly one real point", () => {
    const single = input();
    single.pullRequests = [pullRequest("solo", at(1), 40)];
    const result = calculateBranchListMetrics(single, sevenDayWindows());
    expect(result.medianPrSize.series).toBeUndefined();
    expect(result.medianPrSize.current.value).toBe(40);
  });

  it("draws a series that reaches exactly two real points", () => {
    const pair = input();
    pair.pullRequests = [
      pullRequest("first", at(5), 20),
      pullRequest("second", at(1), 60),
    ];
    const result = calculateBranchListMetrics(pair, sevenDayWindows());
    expect(result.medianPrSize.series).toEqual([
      null,
      null,
      20,
      null,
      null,
      null,
      60,
    ]);
  });

  it("omits a series whose every bucket is unknown", () => {
    const empty = input();
    const result = calculateBranchListMetrics(empty, sevenDayWindows());
    expect(result.medianPrSize.series).toBeUndefined();
  });
});
