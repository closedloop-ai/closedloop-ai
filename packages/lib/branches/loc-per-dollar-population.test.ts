import {
  BranchMetricAvailability,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { locPerDollarFromLines } from "@repo/api/src/utils/loc-per-dollar";
import { describe, expect, it } from "vitest";
import {
  type BranchListMetricInput,
  type BranchMetricCostContribution,
  calculateBranchListMetrics,
} from "./branch-list-metrics";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";
import type { BranchMetricLocContribution } from "./branch-publication-loc";

const NOW = new Date("2026-09-08T18:05:33.852Z");
const IN_WINDOW = "2026-09-07T12:00:00.000Z";
const COVERED_BRANCH = "branch-cost-known";
const UNCOVERED_BRANCH = "branch-cost-unknown";

const PRODUCTION_COHORT_LOC = 2_521_230;

const PRODUCTION_KNOWN_COST_USD = 20.390_182_633_333_34;

const PRODUCTION_RENDERED_RATIO = 123_649.211_257_105_74;

function costContribution(
  overrides: Partial<BranchMetricCostContribution> = {}
): BranchMetricCostContribution {
  return {
    sourceEventId: "cost-event-1",
    branchId: COVERED_BRANCH,
    sessionId: "session-1",
    occurredAt: IN_WINDOW,
    costUsd: PRODUCTION_KNOWN_COST_USD,
    qualifyingBranchCount: 1,
    ...overrides,
  };
}

function locContribution(
  overrides: Partial<BranchMetricLocContribution> = {}
): BranchMetricLocContribution {
  return {
    sourceEventId: "publication-1",
    branchId: COVERED_BRANCH,
    occurredAt: IN_WINDOW,
    additions: PRODUCTION_COHORT_LOC,
    deletions: 0,
    ...overrides,
  };
}

function partialCostCoverageInput(): BranchListMetricInput {
  return {
    cohortSize: 2,
    lastActiveEvents: [],
    lastActiveCoverageComplete: true,
    statusSnapshots: [COVERED_BRANCH, UNCOVERED_BRANCH].map((branchId) => ({
      branchId,
      currentActive: true,
      priorActive: null,
      lastActivityAt: IN_WINDOW,
    })),
    locContributions: [locContribution()],
    locCoverageComplete: true,
    locCompleteBranchIds: [COVERED_BRANCH, UNCOVERED_BRANCH],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [costContribution()],
    costCompleteBranchIds: [COVERED_BRANCH],
    locPerDollarCostCoverageComplete: false,
  };
}

function completeCoverageInput(
  coveredCostUsd: number,
  uncoveredCostUsd: number
): BranchListMetricInput {
  return {
    ...partialCostCoverageInput(),
    costContributions: [
      costContribution({ costUsd: coveredCostUsd }),
      costContribution({
        sourceEventId: "cost-event-2",
        branchId: UNCOVERED_BRANCH,
        sessionId: "session-2",
        costUsd: uncoveredCostUsd,
      }),
    ],
    costCompleteBranchIds: [COVERED_BRANCH, UNCOVERED_BRANCH],
    locPerDollarCostCoverageComplete: true,
  };
}

function bundleFor(input: BranchListMetricInput) {
  return calculateBranchListMetrics(
    input,
    buildAdjacentBranchMetricWindows(BranchMetricPeriod.All, NOW)
  );
}

describe("ISS-9972 the shipped LOC/$ field answers with one denominator", () => {
  it("publishes the partial-coverage reading the production cohort produced", () => {
    const bundle = bundleFor(partialCostCoverageInput());

    expect(bundle.locPerDollar.current.state).toBe(
      BranchMetricAvailability.Partial
    );
    expect(bundle.locPerDollar.current.value).toBeCloseTo(
      PRODUCTION_RENDERED_RATIO,
      6
    );
  });

  it("keeps out-of-cohort qualifying spend in the denominator", () => {
    const input = completeCoverageInput(PRODUCTION_KNOWN_COST_USD, 4);
    input.locPerDollarCostContributions = [
      ...input.costContributions,
      costContribution({
        sourceEventId: "cost-event-outside",
        branchId: "branch-outside-cohort",
        sessionId: "session-outside",
        costUsd: 250,
      }),
    ];

    expect(bundleFor(input).locPerDollar.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: PRODUCTION_COHORT_LOC / (PRODUCTION_KNOWN_COST_USD + 4 + 250),
    });
  });
});

describe("ISS-9732 Sessions and Branches agree over the same sessions", () => {
  it("produces the same LOC/$ from the Sessions helper and the Branches kernel", () => {
    const coveredCostUsd = 12.5;
    const uncoveredCostUsd = 7.5;
    const bundle = bundleFor(
      completeCoverageInput(coveredCostUsd, uncoveredCostUsd)
    );

    const sessionsRatio = locPerDollarFromLines(
      PRODUCTION_COHORT_LOC,
      coveredCostUsd + uncoveredCostUsd
    );

    expect(sessionsRatio).not.toBeNull();
    expect(bundle.locPerDollar.current.value).toBe(sessionsRatio);
  });

  it("declines on both surfaces when the population has no dollars", () => {
    const bundle = bundleFor(completeCoverageInput(0, 0));

    expect(locPerDollarFromLines(PRODUCTION_COHORT_LOC, 0)).toBeNull();
    expect(bundle.locPerDollar.current.value).toBeNull();
  });
});
