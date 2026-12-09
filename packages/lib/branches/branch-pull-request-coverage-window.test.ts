import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import {
  type BranchListMetricInput,
  type BranchMetricPullRequestCoverageGap,
  calculateBranchListMetrics,
} from "./branch-list-metrics";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";

const NOW = new Date("2026-08-03T21:00:00.000Z");
const IN_WINDOW = "2026-08-01T12:00:00.000Z";
const BEFORE_WINDOW = "2026-06-01T00:00:00.000Z";

describe("ISS-9959: per-window pull-request coverage", () => {
  it("clears a window no observed gap instant lands in, while the cohort flag is false", () => {
    const result = metricsFor({
      pullRequestCoverageComplete: false,
      pullRequestCoverageGaps: [{ branchId: "a", occurredAt: BEFORE_WINDOW }],
    });

    expect(result.medianPrSize.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 40,
    });
    expect(result.mergeRatePct.current).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 100,
    });
  });

  it("clears a window when the producer supplies an EMPTY gap list", () => {
    const result = metricsFor({
      pullRequestCoverageComplete: false,
      pullRequestCoverageGaps: [],
    });

    expect(result.mergeRatePct.current.state).toBe(
      BranchMetricAvailability.Complete
    );
    expect(result.medianPrSize.current.state).toBe(
      BranchMetricAvailability.Complete
    );
  });

  it("stars the window, names its cause, and claims no coverage it cannot prove", () => {
    const result = metricsFor({
      pullRequestCoverageComplete: false,
      pullRequestCoverageGaps: [{ branchId: "a", occurredAt: IN_WINDOW }],
    });

    expect(result.medianPrSize.current.state).toBe(
      BranchMetricAvailability.Partial
    );
    expect(result.mergeRatePct.current).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 100,
      disclosure: BranchMetricDisclosure.PrCoverageIncomplete,
    });
  });

  it("poisons every window when the gap cannot be placed at all", () => {
    const result = metricsFor({
      pullRequestCoverageComplete: false,
      pullRequestCoverageGaps: [{ occurredAt: null }],
    });

    expect(result.medianPrSize.current.state).toBe(
      BranchMetricAvailability.Partial
    );
    expect(result.mergeRatePct.current.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("poisons an all-time window, which every observed instant falls inside", () => {
    const result = metricsFor(
      {
        pullRequestCoverageComplete: false,
        pullRequestCoverageGaps: [{ branchId: "a", occurredAt: BEFORE_WINDOW }],
      },
      BranchMetricPeriod.All
    );

    expect(result.mergeRatePct.current.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("falls back to the cohort flag when the producer omits gaps entirely", () => {
    const complete = metricsFor({ pullRequestCoverageComplete: true });
    const incomplete = metricsFor({ pullRequestCoverageComplete: false });

    expect(complete.mergeRatePct.current.state).toBe(
      BranchMetricAvailability.Complete
    );
    expect(incomplete.mergeRatePct.current.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("keeps a twinned identity in merge rate's population instead of erasing it", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      NOW
    );
    const result = calculateBranchListMetrics(
      {
        ...baseInput(),
        pullRequestCoverageComplete: true,
        pullRequests: [
          pullRequest("repo#1", IN_WINDOW, null, 10, 30),
          pullRequest("repo#2", IN_WINDOW, null, 1, 1),
          pullRequest("repo#2", IN_WINDOW, null, 500, 500),
        ],
      },
      windows
    );

    expect(result.mergeRatePct.current).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 100,
      coverage: { included: 2, total: 2 },
      disclosure: BranchMetricDisclosure.PrCoverageIncomplete,
    });
  });

  it("counts a lifecycle-contradicted identity in merge rate's total, not its numerator", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      NOW
    );
    const result = calculateBranchListMetrics(
      {
        ...baseInput(),
        pullRequestCoverageComplete: true,
        pullRequests: [
          pullRequest("repo#1", IN_WINDOW, null, 10, 30),
          pullRequest("repo#2", IN_WINDOW, null, 5, 5),
          pullRequest("repo#2", null, null, 5, 5),
        ],
      },
      windows
    );

    expect(result.mergeRatePct.current).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 100,
      coverage: { included: 1, total: 2 },
      disclosure: BranchMetricDisclosure.PrCoverageIncomplete,
    });
  });
});

function metricsFor(
  coverage: {
    pullRequestCoverageComplete: boolean;
    pullRequestCoverageGaps?: readonly BranchMetricPullRequestCoverageGap[];
  },
  period: BranchMetricPeriod = BranchMetricPeriod.SevenDays
) {
  return calculateBranchListMetrics(
    {
      ...baseInput(),
      pullRequestCoverageComplete: coverage.pullRequestCoverageComplete,
      ...(coverage.pullRequestCoverageGaps === undefined
        ? {}
        : { pullRequestCoverageGaps: coverage.pullRequestCoverageGaps }),
      pullRequests: [pullRequest("repo#1", IN_WINDOW, null, 10, 30)],
    },
    buildAdjacentBranchMetricWindows(period, NOW)
  );
}

function baseInput(): BranchListMetricInput {
  return {
    cohortSize: 1,
    lastActiveCoverageComplete: true,
    lastActiveEvents: [{ sourceEventId: "event-a", occurredAt: IN_WINDOW }],
    statusSnapshots: [
      { branchId: "a", currentActive: true, priorActive: null },
    ],
    locContributions: [],
    locCompleteBranchIds: ["a"],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [],
    costCompleteBranchIds: ["a"],
  };
}

function pullRequest(
  identity: string,
  mergedAt: string | null,
  closedAt: string | null,
  additions: number | null,
  deletions: number | null
) {
  return { identity, mergedAt, closedAt, additions, deletions };
}
