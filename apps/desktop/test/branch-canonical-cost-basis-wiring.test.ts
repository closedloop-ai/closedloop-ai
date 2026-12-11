import assert from "node:assert/strict";
import {
  BranchLifecycleBoundaryKind,
  BranchStatus,
  encodeBranchId,
} from "@repo/api/src/types/branch";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { GitHubPRState } from "@repo/api/src/types/github";
import { test } from "vitest";
import { projectDesktopCanonicalMetrics } from "../src/main/branch/branch-canonical-metric-projection.js";
import type {
  BranchLinkRow,
  BranchPrRow,
} from "../src/main/database/branch-reads.js";
import { makeBranchRowFixture } from "./shared-branches-test-helpers.js";

const BRANCH_NAME = "feature/canonical-basis";
const REPO = "acme/web";
const PUBLISHED_LINES = 1000;
const ATTRIBUTED_COST_USD = 100;
const CANONICAL_COST_USD = 200;

test("desktop forwards the canonical total estimated cost to the kernel", () => {
  const metrics = projectMetrics(CANONICAL_COST_USD);

  assert.deepEqual(metrics.locPerDollar.current, {
    state: BranchMetricAvailability.Complete,
    value: PUBLISHED_LINES / ATTRIBUTED_COST_USD,
  });
  assert.deepEqual(metrics.canonicalLocPerDollar?.current, {
    state: BranchMetricAvailability.Complete,
    value: PUBLISHED_LINES / CANONICAL_COST_USD,
  });
});

test("desktop omits the canonical ratio when the caller has no total", () => {
  const metrics = projectMetrics(undefined);

  assert.deepEqual(metrics.canonicalLocPerDollar?.current, {
    state: BranchMetricAvailability.Unavailable,
    value: null,
  });
  assert.equal(
    metrics.locPerDollar.current.state,
    BranchMetricAvailability.Complete
  );
});

function projectMetrics(canonicalEstimatedCostUsd: number | undefined) {
  const branch = makeBranchRowFixture({
    id: encodeBranchId({ repoFullName: REPO, branchName: BRANCH_NAME }),
    repoFullName: REPO,
    branchName: BRANCH_NAME,
    status: BranchStatus.Merged,
    lastActivityAt: "2026-08-01T00:00:00.000Z",
  });
  const links = [
    { ...publicationLink(), successfulPushAt: "2026-07-31T00:00:00.000Z" },
  ];
  return projectDesktopCanonicalMetrics(
    [branch],
    links,
    [mergedPullRequest()],
    {
      startDate: "2026-07-04T00:00:00.000Z",
      endDate: "2026-08-03T00:00:00.000Z",
    },
    new Date("2026-08-03T00:00:00.000Z"),
    [usageEvent()],
    new Map([["session-1", 1]]),
    {
      activitySegmentRows: [activitySegment()],
      lifecycleEventRows: [lifecycleEvent()],
    },
    true,
    true,
    [branch],
    links,
    canonicalEstimatedCostUsd
  );
}

function mergedPullRequest(): BranchPrRow {
  return {
    repoFullName: REPO,
    branchName: BRANCH_NAME,
    prNumber: 10,
    prUrl: null,
    title: null,
    state: GitHubPRState.Merged,
    isDraft: false,
    mergedAt: "2026-08-01T00:00:00.000Z",
    closedAt: "2026-08-01T00:00:00.000Z",
    openedAt: "2026-07-30T00:00:00.000Z",
    observedAt: "2026-08-01T01:00:00.000Z",
    linesAdded: 500,
    linesRemoved: 500,
    filesChanged: 1,
  };
}

function publicationLink(): BranchLinkRow {
  return {
    repoFullName: REPO,
    branchName: BRANCH_NAME,
    hasLocalPublication: true,
    successfulPushAt: "2026-08-02T00:00:00.000Z",
    sessionId: "session-1",
    sessionName: "work",
    isPrimary: true,
    observedAt: "2026-08-02T00:00:00.000Z",
    activityAt: "2026-08-02T00:00:00.000Z",
    linesAdded: null,
    linesRemoved: null,
    filesChanged: null,
    ownerUserId: null,
    priority: null,
  };
}

function usageEvent() {
  return {
    eventRowId: "1",
    eventFingerprint: "event-1",
    sessionId: "session-1",
    model: "test-model",
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheWrite5mTokens: null,
    cacheWrite1hTokens: null,
    billingMode: null,
    createdAt: "2026-08-01T00:00:00.000Z",
    sessionStartedAt: "2026-08-01T00:00:00.000Z",
    costUsdEstimated: ATTRIBUTED_COST_USD,
  };
}

function activitySegment() {
  return {
    sessionId: "session-1",
    phase: "implement",
    startMs: Date.parse("2026-08-01T00:00:00.000Z"),
    endMs: Date.parse("2026-08-01T00:01:00.000Z"),
    confidence: 1,
  };
}

function lifecycleEvent() {
  return {
    repoFullName: REPO,
    branchName: BRANCH_NAME,
    sessionId: "session-1",
    sessionStartedAt: "2026-08-01T00:00:00.000Z",
    sessionEndedAt: "2026-08-01T00:01:00.000Z",
    kind: BranchLifecycleBoundaryKind.BranchWrite,
    observedAt: "2026-08-01T00:00:30.000Z",
    evidenceId: "push-1",
    method: "git_push",
  };
}
