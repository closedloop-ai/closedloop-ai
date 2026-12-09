import {
  BranchMetricAvailability,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import type {
  BranchListMetricInput,
  BranchMetricCostContribution,
} from "./branch-list-metrics";
import { calculateMetricsWithSpendFacts as calculateBranchListMetrics } from "./branch-list-metrics.test-helpers";
import { buildAdjacentBranchMetricWindows } from "./branch-metric-windows";
import {
  type BranchMetricLocContribution,
  BranchPublicationLocSource,
} from "./branch-publication-loc";

const NOW = new Date("2026-09-08T18:05:33.852Z");
const IN_WINDOW = "2026-09-07T12:00:00.000Z";
const BEFORE_WINDOW = "2024-01-01T00:00:00.000Z";
const PUSHED_BRANCH = "branch-pushed";
const MERGED_ONLY_BRANCH = "branch-merged-only";

const PUSHED_LINES = 1000;
const MERGED_ONLY_LINES = 500;
const COST_USD = 250;
const PUSHED_LOC_PER_DOLLAR = 4;

function pushContribution(
  overrides: Partial<BranchMetricLocContribution> = {}
): BranchMetricLocContribution {
  return {
    sourceEventId: "successful-push:1",
    changeIdentity: "acme/repo:aaaa1111",
    branchId: PUSHED_BRANCH,
    occurredAt: IN_WINDOW,
    additions: 900,
    deletions: 100,
    source: BranchPublicationLocSource.SuccessfulPush,
    ...overrides,
  };
}

function mergedContribution(
  overrides: Partial<BranchMetricLocContribution> = {}
): BranchMetricLocContribution {
  return {
    sourceEventId: "merged-pr:1",
    changeIdentity: "acme/repo:bbbb2222",
    branchId: MERGED_ONLY_BRANCH,
    occurredAt: IN_WINDOW,
    additions: MERGED_ONLY_LINES,
    deletions: 0,
    source: BranchPublicationLocSource.MergedPullRequest,
    ...overrides,
  };
}

function costContribution(): BranchMetricCostContribution {
  return {
    sourceEventId: "cost-event-1",
    branchId: PUSHED_BRANCH,
    sessionId: "session-1",
    occurredAt: IN_WINDOW,
    costUsd: COST_USD,
    qualifyingBranchCount: 1,
  };
}

function inputWith(
  locContributions: readonly BranchMetricLocContribution[]
): BranchListMetricInput {
  return {
    cohortSize: 2,
    lastActiveEvents: [],
    lastActiveCoverageComplete: true,
    statusSnapshots: [PUSHED_BRANCH, MERGED_ONLY_BRANCH].map((branchId) => ({
      branchId,
      currentActive: true,
      priorActive: null,
      lastActivityAt: IN_WINDOW,
    })),
    locContributions,
    locCoverageComplete: true,
    locCompleteBranchIds: [PUSHED_BRANCH, MERGED_ONLY_BRANCH],
    pullRequests: [],
    pullRequestCoverageComplete: true,
    costContributions: [costContribution()],
    costCompleteBranchIds: [PUSHED_BRANCH, MERGED_ONLY_BRANCH],
  };
}

function bundleFor(input: BranchListMetricInput) {
  return calculateBranchListMetrics(
    input,
    buildAdjacentBranchMetricWindows(BranchMetricPeriod.All, NOW)
  );
}

function windowedBundleFor(input: BranchListMetricInput) {
  return calculateBranchListMetrics(
    input,
    buildAdjacentBranchMetricWindows(BranchMetricPeriod.SevenDays, NOW)
  );
}

describe("ISS-9957 the Branches numerator counts pushed lines only", () => {
  it("excludes merged-PR lines that no push observation represents", () => {
    const bundle = bundleFor(
      inputWith([pushContribution(), mergedContribution()])
    );

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
  });

  it("marks the total incomplete when merged evidence has no push sibling", () => {
    const bundle = bundleFor(
      inputWith([pushContribution(), mergedContribution()])
    );

    expect(bundle.totalLocPushed?.current.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("counts a commit that was both pushed and merged exactly once", () => {
    const bundle = bundleFor(
      inputWith([
        pushContribution(),
        mergedContribution({
          sourceEventId: "merged-pr:same-commit",
          changeIdentity: "acme/repo:aaaa1111",
          branchId: PUSHED_BRANCH,
          additions: 900,
          deletions: 100,
        }),
      ])
    );

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
    expect(bundle.totalLocPushed?.current.state).toBe(
      BranchMetricAvailability.Complete
    );
  });

  it("is unavailable, never zero, when no push evidence exists at all", () => {
    const bundle = bundleFor(inputWith([mergedContribution()]));

    expect(bundle.totalLocPushed?.current).toEqual({
      state: BranchMetricAvailability.Unavailable,
      value: null,
    });
  });

  it("withholds a total when every pushed change is contested", () => {
    const bundle = bundleFor(
      inputWith([
        pushContribution(),
        mergedContribution({
          sourceEventId: "merged-pr:disagrees",
          changeIdentity: "acme/repo:aaaa1111",
          branchId: PUSHED_BRANCH,
          additions: 4242,
          deletions: 0,
        }),
      ])
    );

    expect(bundle.totalLocPushed?.current).toEqual({
      state: BranchMetricAvailability.Unavailable,
      value: null,
    });
  });

  it("treats an untagged contribution as unproven rather than as a push", () => {
    const bundle = bundleFor(
      inputWith([pushContribution(), mergedContribution({ source: undefined })])
    );

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
    expect(bundle.totalLocPushed?.current.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("stays complete when the only unpushed merged row predates the window", () => {
    const bundle = windowedBundleFor(
      inputWith([
        pushContribution(),
        mergedContribution({ occurredAt: BEFORE_WINDOW }),
      ])
    );

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
    expect(bundle.totalLocPushed?.current.state).toBe(
      BranchMetricAvailability.Complete
    );
  });

  it("does not count a merged row as pushed when its push twin is malformed", () => {
    const bundle = bundleFor(
      inputWith([
        pushContribution(),
        pushContribution({
          sourceEventId: "successful-push:malformed",
          changeIdentity: "acme/repo:cccc3333",
          branchId: MERGED_ONLY_BRANCH,
          additions: -1,
        }),
        mergedContribution({
          sourceEventId: "merged-pr:malformed-push-twin",
          changeIdentity: "acme/repo:cccc3333",
          branchId: MERGED_ONLY_BRANCH,
          additions: MERGED_ONLY_LINES,
          deletions: 0,
        }),
      ])
    );

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
  });
});

describe("ISS-9958 LOC per $ divides the spend figure shown beside it", () => {
  it("reconciles with the LOC total and the spend total on the same bundle", () => {
    const bundle = bundleFor(inputWith([pushContribution()]));

    expect(bundle.totalLocPushed?.current.value).toBe(PUSHED_LINES);
    expect(bundle.aiSpendUsd.current.value).toBe(COST_USD);
    expect(bundle.pushedLocPerDollar?.current.value).toBe(
      PUSHED_LOC_PER_DOLLAR
    );
  });

  it("still publishes a ratio when the pushed total is incomplete", () => {
    const bundle = bundleFor(
      inputWith([pushContribution(), mergedContribution()])
    );

    expect(bundle.pushedLocPerDollar?.current.state).toBe(
      BranchMetricAvailability.Partial
    );
    expect(bundle.pushedLocPerDollar?.current.value).toBe(
      PUSHED_LOC_PER_DOLLAR
    );
  });

  it("withholds the ratio rather than inventing one with no push evidence", () => {
    const bundle = bundleFor(inputWith([mergedContribution()]));

    expect(bundle.pushedLocPerDollar?.current).toEqual({
      state: BranchMetricAvailability.Unavailable,
      value: null,
    });
  });
});
