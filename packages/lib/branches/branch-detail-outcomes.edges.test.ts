import type { BranchAssociatedPullRequest } from "@repo/api/src/types/branch-associated-pull-request";
import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
  BranchMetricPullRequestOutcome,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  BranchPhaseAttributionCompletenessReason,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { describe, expect, it } from "vitest";
import { rollupTotalUsd } from "./__tests__/branch-phase-attribution-fixture";
import { expectPartialMetric } from "./__tests__/coverage-narrowing";
import {
  branchMetricCycleFromPullRequest,
  calculateBranchDetailMetrics,
} from "./branch-detail-outcomes";

const OPENED = "2026-08-01T10:00:00.000Z";
const PUSH = "2026-08-01T11:00:00.000Z";
const TERMINAL = "2026-08-01T13:00:00.000Z";

function pr(
  state: GitHubPRState,
  isDraft: boolean,
  mergedAt: string | null,
  closedAt: string | null
): BranchAssociatedPullRequest {
  return {
    id: "acme/web#1",
    repositoryFullName: "acme/web",
    number: 1,
    title: null,
    url: null,
    state,
    isDraft,
    reviewDecision: null,
    openedAt: OPENED,
    closedAt,
    mergedAt,
  };
}

function emptyAttribution(): BranchPhaseAttributionResult {
  return {
    segments: [],
    rollups: [
      {
        phase: BranchVisibleLifecyclePhase.Build,
        estimatedCostUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        durationMs: 0,
        sessionCount: 0,
      },
      {
        phase: BranchVisibleLifecyclePhase.Review,
        estimatedCostUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        durationMs: 0,
        sessionCount: 0,
      },
      {
        phase: BranchVisibleLifecyclePhase.Rework,
        estimatedCostUsd: 0,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        durationMs: 0,
        sessionCount: 0,
      },
    ],
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: 0,
    },
  };
}

function mergedCycle() {
  return {
    cycleId: "acme/web#1",
    openedAt: OPENED,
    terminalAt: TERMINAL,
    outcome: BranchMetricPullRequestOutcome.Merged,
    successfulPushes: [{ cycleId: "acme/web#1", occurredAt: PUSH }],
  };
}

describe("branchMetricCycleFromPullRequest", () => {
  it("returns null when pullRequest is null", () => {
    const result = branchMetricCycleFromPullRequest(null, null);
    expect(result).toBeNull();
  });

  it("produces Merged outcome when mergedAt is set", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Merged, false, TERMINAL, TERMINAL),
      PUSH
    );
    expect(result?.outcome).toBe(BranchMetricPullRequestOutcome.Merged);
    expect(result?.terminalAt).toBe(TERMINAL);
    expect(result?.successfulPushes).toHaveLength(1);
    expect(result?.successfulPushes[0].occurredAt).toBe(PUSH);
  });

  it("produces ClosedUnmerged outcome for a closed (non-merged) PR", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Closed, false, null, TERMINAL),
      null
    );
    expect(result?.outcome).toBe(BranchMetricPullRequestOutcome.ClosedUnmerged);
    expect(result?.terminalAt).toBe(TERMINAL);
    expect(result?.successfulPushes).toHaveLength(0);
  });

  it("returns null for an unobserved pull request, and a cycle without the flag", () => {
    const unobserved = branchMetricCycleFromPullRequest(
      {
        ...pr(GitHubPRState.Open, false, null, null),
        lifecycleObserved: false,
      },
      PUSH
    );
    const observed = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Open, false, null, null),
      PUSH
    );

    expect(unobserved).toBeNull();
    expect(observed?.outcome).toBe(BranchMetricPullRequestOutcome.Open);
  });

  it("produces Draft outcome for an open PR marked as draft", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Open, true, null, null),
      null
    );
    expect(result?.outcome).toBe(BranchMetricPullRequestOutcome.Draft);
    expect(result?.terminalAt).toBeNull();
    expect(result?.successfulPushes).toHaveLength(0);
  });

  it("produces Open outcome for a non-draft open PR", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Open, false, null, null),
      null
    );
    expect(result?.outcome).toBe(BranchMetricPullRequestOutcome.Open);
    expect(result?.openedAt).toBe(OPENED);
  });

  it("populates successfulPushes when successfulPushAt is provided", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Open, false, null, null),
      PUSH
    );
    expect(result?.successfulPushes).toHaveLength(1);
    expect(result?.successfulPushes[0].occurredAt).toBe(PUSH);
  });

  it("produces empty successfulPushes when no push timestamp is provided", () => {
    const result = branchMetricCycleFromPullRequest(
      pr(GitHubPRState.Closed, false, null, TERMINAL),
      null
    );
    expect(result?.successfulPushes).toHaveLength(0);
  });
});

describe("calculateBranchDetailMetrics with null selectedCycle", () => {
  it("returns Unavailable lead, abandonment, and idle when selectedCycle is null", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 10,
      selectedPrDeletions: 5,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: null,
    });
    expect(metrics.leadTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
    expect(metrics.abandonmentTimeMs.state).toBe(
      BranchMetricAvailability.Unavailable
    );
    expect(metrics.idleTimeMs.state).toBe(
      BranchMetricAvailability.NotApplicable
    );
  });
});

describe("calculateBranchDetailMetrics — locPerDollar edge cases", () => {
  it("returns Unavailable locPerDollar when selectedPrAdditions is null", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: null,
      selectedPrDeletions: 5,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: mergedCycle(),
    });
    expect(metrics.locPerDollar.state).toBe(
      BranchMetricAvailability.Unavailable
    );
  });

  it("returns Unavailable locPerDollar when selectedPrDeletions is null", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 10,
      selectedPrDeletions: null,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: mergedCycle(),
    });
    expect(metrics.locPerDollar.state).toBe(
      BranchMetricAvailability.Unavailable
    );
  });

  it("returns NotApplicable locPerDollar when cost is complete zero (non-partial)", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 10,
      selectedPrDeletions: 5,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: mergedCycle(),
    });
    expect(metrics.locPerDollar.state).toBe(
      BranchMetricAvailability.NotApplicable
    );
  });

  it("returns DefaultIncomplete disclosure when loc is incomplete and cost is complete", () => {
    const attribution: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      rollups: [
        {
          phase: BranchVisibleLifecyclePhase.Build,
          estimatedCostUsd: 5,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 1,
        },
        {
          phase: BranchVisibleLifecyclePhase.Review,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
        {
          phase: BranchVisibleLifecyclePhase.Rework,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
      ],
      coverage: {
        completeness: BranchPhaseAttributionCompleteness.Complete,
        subtotalUsd: 5,
      },
    };
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 50,
      selectedPrDeletions: 0,
      selectedPrLocComplete: false,
      attributedCostUsd: rollupTotalUsd(attribution),
      phaseAttribution: attribution,
      selectedCycle: mergedCycle(),
    });
    expect(metrics.locPerDollar.state).toBe(BranchMetricAvailability.Partial);
    expect(expectPartialMetric(metrics.locPerDollar).disclosure).toBe(
      BranchMetricDisclosure.LocIncomplete
    );
  });
});

describe("calculateBranchDetailMetrics — calculateOutcome edge cases", () => {
  it("returns Unavailable lead time for a Merged cycle with null terminalAt", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: {
        cycleId: "c1",
        openedAt: OPENED,
        terminalAt: null,
        outcome: BranchMetricPullRequestOutcome.Merged,
        successfulPushes: [],
      },
    });
    expect(metrics.leadTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
    expect(metrics.abandonmentTimeMs.state).toBe(
      BranchMetricAvailability.NotApplicable
    );
    expect(metrics.idleTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });

  it("skips a push anchor with null occurredAt", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: {
        cycleId: "c1",
        openedAt: OPENED,
        terminalAt: TERMINAL,
        outcome: BranchMetricPullRequestOutcome.Merged,
        successfulPushes: [{ cycleId: "c1", occurredAt: null }],
      },
    });
    expect(metrics.leadTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });

  it("skips a push anchor whose occurredAt is after terminalAt", () => {
    const afterTerminal = "2026-08-02T00:00:00.000Z";
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: {
        cycleId: "c1",
        openedAt: OPENED,
        terminalAt: TERMINAL,
        outcome: BranchMetricPullRequestOutcome.Merged,
        successfulPushes: [{ cycleId: "c1", occurredAt: afterTerminal }],
      },
    });
    expect(metrics.leadTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });
});

describe("calculateBranchDetailMetrics — calculateIdle edge cases", () => {
  it("returns Unavailable idle when attribution coverage is Unavailable and span is non-null", () => {
    const unavailableAttrib: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      coverage: {
        completeness: BranchPhaseAttributionCompleteness.Unavailable,
        reason:
          BranchPhaseAttributionCompletenessReason.MissingActivitySegments,
      },
    };
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(unavailableAttrib),
      phaseAttribution: unavailableAttrib,
      selectedCycle: mergedCycle(),
    });
    expect(metrics.idleTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });

  it("returns Unavailable idle for Partial coverage with a non-PricingIncomplete reason", () => {
    const partialOther: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      rollups: [
        {
          phase: BranchVisibleLifecyclePhase.Build,
          estimatedCostUsd: 2,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 1,
        },
        {
          phase: BranchVisibleLifecyclePhase.Review,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
        {
          phase: BranchVisibleLifecyclePhase.Rework,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
      ],
      coverage: {
        completeness: BranchPhaseAttributionCompleteness.Partial,
        reason: BranchPhaseAttributionCompletenessReason.CoverageCapped,
        subtotalUsd: 2,
      },
    };
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(partialOther),
      phaseAttribution: partialOther,
      selectedCycle: mergedCycle(),
    });
    expect(metrics.idleTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });

  it("loses idle availability for Partial/LifecycleIncomplete but keeps it for Partial/PricingIncomplete", () => {
    const lifecycleIncomplete: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      coverage: {
        completeness: BranchPhaseAttributionCompleteness.Partial,
        reason: BranchPhaseAttributionCompletenessReason.LifecycleIncomplete,
        subtotalUsd: 0,
      },
    };
    const lifecycleIncompleteMetrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(lifecycleIncomplete),
      phaseAttribution: lifecycleIncomplete,
      selectedCycle: mergedCycle(),
    });
    expect(lifecycleIncompleteMetrics.idleTimeMs.state).toBe(
      BranchMetricAvailability.Unavailable
    );

    const pricingIncomplete: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      coverage: {
        completeness: BranchPhaseAttributionCompleteness.Partial,
        reason: BranchPhaseAttributionCompletenessReason.PricingIncomplete,
        subtotalUsd: 0,
      },
    };
    const pricingIncompleteMetrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(pricingIncomplete),
      phaseAttribution: pricingIncomplete,
      selectedCycle: mergedCycle(),
    });
    expect(pricingIncompleteMetrics.idleTimeMs.state).toBe(
      BranchMetricAvailability.Complete
    );
  });

  it("returns Unavailable idle when a segment has malformed (non-finite) bounds", () => {
    const malformedAttrib: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      segments: [
        {
          sessionId: "s1",
          sequence: 0,
          phase: BranchVisibleLifecyclePhase.Build,
          startMs: Number.NaN,
          endMs: Number.NaN,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          evidenceIds: [],
        },
      ],
      rollups: [
        {
          phase: BranchVisibleLifecyclePhase.Build,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 1,
        },
        {
          phase: BranchVisibleLifecyclePhase.Review,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
        {
          phase: BranchVisibleLifecyclePhase.Rework,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
      ],
    };
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(malformedAttrib),
      phaseAttribution: malformedAttrib,
      selectedCycle: mergedCycle(),
    });
    expect(metrics.idleTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });

  it("returns Unavailable idle when a segment has inverted bounds (endMs < startMs)", () => {
    const t = Date.parse(PUSH);
    const invertedAttrib: BranchPhaseAttributionResult = {
      ...emptyAttribution(),
      segments: [
        {
          sessionId: "s1",
          sequence: 0,
          phase: BranchVisibleLifecyclePhase.Build,
          startMs: t + 1000,
          endMs: t,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          evidenceIds: [],
        },
      ],
      rollups: [
        {
          phase: BranchVisibleLifecyclePhase.Build,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 1,
        },
        {
          phase: BranchVisibleLifecyclePhase.Review,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
        {
          phase: BranchVisibleLifecyclePhase.Rework,
          estimatedCostUsd: 0,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          durationMs: 0,
          sessionCount: 0,
        },
      ],
    };
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(invertedAttrib),
      phaseAttribution: invertedAttrib,
      selectedCycle: mergedCycle(),
    });
    expect(metrics.idleTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });
});

describe("calculateBranchDetailMetrics — parseTimestamp NaN arm (non-null unparseable terminalAt)", () => {
  it("returns Unavailable lead time for a Merged cycle with a non-null, unparseable terminalAt", () => {
    const metrics = calculateBranchDetailMetrics({
      selectedPrAdditions: 1,
      selectedPrDeletions: 0,
      selectedPrLocComplete: true,
      attributedCostUsd: rollupTotalUsd(emptyAttribution()),
      phaseAttribution: emptyAttribution(),
      selectedCycle: {
        cycleId: "c1",
        openedAt: OPENED,
        terminalAt: "bad-date",
        outcome: BranchMetricPullRequestOutcome.Merged,
        successfulPushes: [],
      },
    });
    expect(metrics.leadTimeMs.state).toBe(BranchMetricAvailability.Unavailable);
  });
});
