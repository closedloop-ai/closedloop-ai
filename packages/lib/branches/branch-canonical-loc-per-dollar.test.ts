import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import {
  type BranchListMetricInput,
  calculateBranchListMetrics,
} from "./branch-list-metrics";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";
import { BranchPublicationLocSource } from "./branch-publication-loc";

const NOW = new Date("2026-08-18T12:00:00.000Z");
const CURRENT = "2026-08-17T12:00:00.000Z";

const PUBLISHED_LINES = 100;
const ATTRIBUTED_COST_USD = 50;
const CANONICAL_COST_USD = 25;

describe("ISS-9956 canonical LOC per $ divides total estimated cost", () => {
  it("divides the canonical total, not the attributed-cost fold", () => {
    const bundle = calculate(withBothBases());

    expect(bundle.canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 4,
    });
    expect(bundle.locPerDollar.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 2,
    });
  });

  it("reconciles: lines divided by the published ratio recovers the basis", () => {
    const bundle = calculate(withBothBases());
    const ratio = bundle.canonicalLocPerDollar?.current.value;

    expect(ratio).not.toBeNull();
    expect(PUBLISHED_LINES / (ratio as number)).toBe(CANONICAL_COST_USD);
    expect(PUBLISHED_LINES / (ratio as number)).not.toBe(ATTRIBUTED_COST_USD);
  });

  it("computes the ratio from merged-PR lines alone, with no push in the cohort", () => {
    const input = withBothBases();
    const [contribution] = input.locContributions;

    const bundle = calculate({
      ...input,
      locContributions: [
        {
          ...contribution,
          sourceEventId: "merged-pr-a",
          source: BranchPublicationLocSource.MergedPullRequest,
        },
      ],
    });

    expect(bundle.canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 4,
    });
  });

  it("withholds the ratio when the producer sent no basis", () => {
    const input = withBothBases();
    input.canonicalEstimatedCostUsd = undefined;

    expect(calculate(input).canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Unavailable,
      value: null,
    });
  });

  it("answers N/A for a measured zero basis", () => {
    const input = withBothBases();
    input.canonicalEstimatedCostUsd = 0;

    expect(calculate(input).canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.NotApplicable,
      value: null,
    });
  });

  it("refuses a corrupt basis rather than publishing a confident number", () => {
    for (const corrupt of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const input = withBothBases();
      input.canonicalEstimatedCostUsd = corrupt;

      expect(calculate(input).canonicalLocPerDollar?.current).toEqual({
        state: BranchMetricAvailability.Unavailable,
        value: null,
      });
    }
  });

  it("reports a verified zero-LOC cohort as a real zero, not an unknown", () => {
    const input = withBothBases();
    input.locContributions = [];

    expect(calculate(input).canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 0,
    });
  });

  it("publishes no period comparison, because it cannot compute an honest one", () => {
    const bundle = calculate(withBothBases());

    expect(bundle.canonicalLocPerDollar?.comparison).toBeUndefined();
    expect(bundle.locPerDollar.comparison).toBeDefined();
  });

  it("discloses incomplete publication coverage instead of hiding the ratio", () => {
    const input = withBothBases();
    input.locCoverageComplete = false;

    expect(calculate(input).canonicalLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 4,
      disclosure: BranchMetricDisclosure.LocIncomplete,
    });
  });
});

function calculate(input: BranchListMetricInput) {
  return calculateBranchListMetrics(
    input,
    buildAdjacentBranchMetricWindows(BranchMetricPeriod.SevenDays, NOW)
  );
}

function withBothBases(): BranchListMetricInput {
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
    locPerDollarCostContributions: [
      {
        sourceEventId: "cost-a",
        branchId: "branch-a",
        sessionId: "session-a",
        occurredAt: CURRENT,
        costUsd: ATTRIBUTED_COST_USD,
        qualifyingBranchCount: 1,
      },
    ],
    locPerDollarQualifyingSessionIds: ["session-a"],
    locPerDollarCostCoverageComplete: true,
    canonicalEstimatedCostUsd: CANONICAL_COST_USD,
  };
}
