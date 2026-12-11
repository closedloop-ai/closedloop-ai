import assert from "node:assert/strict";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { GitHubPRState } from "@repo/api/src/types/github";
import { test } from "vitest";
import { projectDesktopCanonicalMetrics } from "../src/main/branch/branch-canonical-metric-projection.js";
import {
  makeBranchPrRowFixture,
  makeBranchRowFixture,
} from "./shared-branches-test-helpers.js";

const WINDOW = {
  startDate: "2026-07-27T00:00:00.000Z",
  endDate: "2026-08-03T00:00:00.000Z",
};
const BOUNDARY = new Date("2026-08-03T00:00:00.000Z");

test("ISS-9959: desktop clears a window whose only shortfall is an ambiguity among PRs it read", () => {
  const metrics = projectDesktopCanonicalMetrics(
    staleAmbiguousCohort(),
    [],
    staleAmbiguousPrRows(),
    WINDOW,
    BOUNDARY
  );

  assert.equal(
    metrics.medianPrSize.current.state,
    BranchMetricAvailability.Complete
  );
  assert.equal(
    metrics.mergeRatePct.current.state,
    BranchMetricAvailability.Complete
  );
});

test("ISS-9959: desktop keeps every window short when a decided PR's instant was never read", () => {
  const metrics = projectDesktopCanonicalMetrics(
    staleAmbiguousCohort(),
    [],
    unreadTerminalPrRows(),
    WINDOW,
    BOUNDARY
  );

  assert.equal(
    metrics.medianPrSize.current.state,
    BranchMetricAvailability.Partial
  );
  assert.equal(
    metrics.mergeRatePct.current.state,
    BranchMetricAvailability.Partial
  );
});

test("ISS-9959: desktop keeps every window short when PR coverage is incomplete", () => {
  const metrics = projectDesktopCanonicalMetrics(
    staleAmbiguousCohort(),
    [],
    staleAmbiguousPrRows(),
    WINDOW,
    BOUNDARY,
    [],
    new Map(),
    undefined,
    true,
    false
  );

  assert.equal(
    metrics.medianPrSize.current.state,
    BranchMetricAvailability.Partial
  );
  assert.equal(
    metrics.mergeRatePct.current.state,
    BranchMetricAvailability.Partial
  );
});

test("desktop does not star a window for a closed draft (operator ruling 2026-10-14)", () => {
  const metrics = projectDesktopCanonicalMetrics(
    staleAmbiguousCohort(),
    [],
    [
      makeBranchPrRowFixture(),
      {
        ...makeBranchPrRowFixture(),
        branchName: "feature/stale-branch",
        prNumber: 2,
        state: GitHubPRState.Closed,
        isDraft: true,
        mergedAt: null,
        closedAt: "2026-08-02T00:00:00.000Z",
        linesAdded: 1000,
        linesRemoved: 0,
      },
    ],
    WINDOW,
    BOUNDARY
  );

  assert.deepEqual(metrics.medianPrSize.current, {
    state: BranchMetricAvailability.Complete,
    value: 12,
  });
  assert.deepEqual(metrics.mergeRatePct.current, {
    state: BranchMetricAvailability.Complete,
    value: 100,
  });
});

function staleAmbiguousCohort() {
  return [
    makeBranchRowFixture({
      id: "merged-branch",
      lastActivityAt: "2026-08-01T00:00:00.000Z",
      canonicalLastActiveAt: {
        state: BranchMetricAvailability.Complete,
        value: "2026-08-01T00:00:00.000Z",
      },
    }),
    makeBranchRowFixture({
      id: "stale-branch",
      lastActivityAt: "2026-06-01T00:00:00.000Z",
      canonicalLastActiveAt: {
        state: BranchMetricAvailability.Complete,
        value: "2026-06-01T00:00:00.000Z",
      },
    }),
  ];
}

function staleAmbiguousPrRows() {
  const active = {
    ...makeBranchPrRowFixture(),
    branchName: "feature/stale-branch",
    state: GitHubPRState.Open,
    mergedAt: null,
    closedAt: null,
  };
  return [
    makeBranchPrRowFixture(),
    { ...active, prNumber: 2 },
    { ...active, prNumber: 3 },
  ];
}

function unreadTerminalPrRows() {
  return [
    makeBranchPrRowFixture(),
    {
      ...makeBranchPrRowFixture(),
      branchName: "feature/stale-branch",
      prNumber: 2,
      state: GitHubPRState.Closed,
      mergedAt: null,
      closedAt: null,
    },
  ];
}
