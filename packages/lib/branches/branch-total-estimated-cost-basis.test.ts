import {
  BranchMetricAvailability,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { describe, expect, it } from "vitest";
import type {
  BranchListMetricInput,
  BranchMetricCostContribution,
} from "./branch-list-metrics";
import { calculateMetricsWithSpendFacts as calculateBranchListMetrics } from "./branch-list-metrics.test-helpers";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";
import { branchMetricCostContributions } from "./branch-phase-cost-contributions";
import type { BranchMetricLocContribution } from "./branch-publication-loc";

const NOW = new Date("2026-09-08T18:05:33.852Z");
const IN_WINDOW = "2026-09-07T12:00:00.000Z";
const BRANCH = "branch-1";
const LINES = 1000;
const CLASSIFIED_COST_USD = 4;
const UNCLASSIFIABLE_COST_USD = 6;
const TOTAL_ESTIMATED_COST_USD = CLASSIFIED_COST_USD + UNCLASSIFIABLE_COST_USD;

function costContribution(
  overrides: Partial<BranchMetricCostContribution> = {}
): BranchMetricCostContribution {
  return {
    sourceEventId: "cost-event-classified",
    branchId: BRANCH,
    sessionId: "session-classified",
    occurredAt: IN_WINDOW,
    costUsd: CLASSIFIED_COST_USD,
    qualifyingBranchCount: 1,
    ...overrides,
  };
}

function locContribution(): BranchMetricLocContribution {
  return {
    sourceEventId: "publication-1",
    branchId: BRANCH,
    occurredAt: IN_WINDOW,
    additions: LINES,
    deletions: 0,
  };
}

function inputWithUnclassifiableSessionCost(): BranchListMetricInput {
  return {
    cohortSize: 1,
    lastActiveEvents: [],
    lastActiveCoverageComplete: true,
    statusSnapshots: [
      {
        branchId: BRANCH,
        currentActive: true,
        priorActive: null,
        lastActivityAt: IN_WINDOW,
      },
    ],
    locContributions: [locContribution()],
    locCoverageComplete: true,
    locCompleteBranchIds: [BRANCH],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [
      costContribution(),
      costContribution({
        sourceEventId: "cost-event-unclassifiable",
        sessionId: "session-unclassifiable",
        costUsd: UNCLASSIFIABLE_COST_USD,
      }),
    ],
    costCompleteBranchIds: [BRANCH],
    locPerDollarCostCoverageComplete: true,
  };
}

function bundleFor(input: BranchListMetricInput) {
  return calculateBranchListMetrics(
    input,
    buildAdjacentBranchMetricWindows(BranchMetricPeriod.All, NOW)
  );
}

describe("ISS-9970 the dollar is total estimated cost, not a phase subset", () => {
  it("counts every cost contribution it receives, with no phase left to filter on", () => {
    const bundle = bundleFor(inputWithUnclassifiableSessionCost());

    expect(bundle.aiSpendUsd.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: TOTAL_ESTIMATED_COST_USD,
    });
  });

  it("divides LOC by that same total, not by the classified subset", () => {
    const bundle = bundleFor(inputWithUnclassifiableSessionCost());

    expect(bundle.locPerDollar.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: LINES / TOTAL_ESTIMATED_COST_USD,
    });
    expect(bundle.locPerDollar.current.value).not.toBe(
      LINES / CLASSIFIED_COST_USD
    );
  });
});

describe("ISS-9970 the producer stops carrying lifecycle phase", () => {
  it("emits cost contributions with no phase key for any phase to filter on", () => {
    const contributions = branchMetricCostContributions(
      new Map([[BRANCH, reviewPhaseAttribution()]])
    );

    expect(contributions).toHaveLength(1);
    for (const contribution of contributions) {
      expect(Object.keys(contribution)).not.toContain("phase");
    }
  });

  it("emits one contribution per cost event whatever phase produced it", () => {
    const contributions = branchMetricCostContributions(
      new Map([[BRANCH, everyPhaseAttribution()]])
    );

    expect(contributions.map((contribution) => contribution.costUsd)).toEqual([
      CLASSIFIED_COST_USD,
      CLASSIFIED_COST_USD,
      CLASSIFIED_COST_USD,
    ]);
  });
});

function attributionSegment(
  phase: BranchVisibleLifecyclePhase,
  sequence: number
): BranchPhaseAttributionResult["segments"][number] {
  return {
    sessionId: `session-${sequence}`,
    sequence,
    phase,
    startMs: Date.parse(IN_WINDOW),
    endMs: Date.parse(IN_WINDOW) + 1,
    estimatedCostUsd: CLASSIFIED_COST_USD,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    evidenceIds: [],
    qualifyingBranchCount: 1,
    costEvents: [
      {
        sourceEventId: `cost-event-${sequence}`,
        occurredAtMs: Date.parse(IN_WINDOW),
        costUsd: CLASSIFIED_COST_USD,
      },
    ],
  };
}

function attributionOf(
  segments: BranchPhaseAttributionResult["segments"]
): BranchPhaseAttributionResult {
  return {
    segments,
    rollups: [],
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: CLASSIFIED_COST_USD * segments.length,
    },
  };
}

function reviewPhaseAttribution(): BranchPhaseAttributionResult {
  return attributionOf([
    attributionSegment(BranchVisibleLifecyclePhase.Review, 0),
  ]);
}

function everyPhaseAttribution(): BranchPhaseAttributionResult {
  return attributionOf([
    attributionSegment(BranchVisibleLifecyclePhase.Build, 0),
    attributionSegment(BranchVisibleLifecyclePhase.Review, 1),
    attributionSegment(BranchVisibleLifecyclePhase.Rework, 2),
  ]);
}
