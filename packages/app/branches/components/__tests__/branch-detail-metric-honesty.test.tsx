import type { BranchSelectedPullRequestDetail } from "@repo/api/src/types/branch";
import type { BranchAssociatedPullRequestCollection } from "@repo/api/src/types/branch-associated-pull-request";
import {
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "@repo/api/src/types/branch-associated-pull-request";
import { BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY } from "@repo/api/src/types/branch-detail-metric-honesty-flag";
import {
  BRANCH_METRIC_DICTIONARY,
  BranchMetricAvailability,
  BranchMetricId,
  type BranchMetricResult,
} from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { makeBranchDetail } from "../../__tests__/branch-fixtures";
import {
  BRANCH_OUTCOME_EVIDENCE_ABSENT,
  BRANCH_OUTCOME_IDLE_UNAVAILABLE_FOOTNOTE,
  BRANCH_OUTCOME_IDLE_UNAVAILABLE_SUMMARY,
} from "../../lib/branch-outcome-copy";
import {
  BRANCH_COST_BREAKDOWN_EVIDENCE_UNAVAILABLE,
  BranchCostToMerge,
} from "../branch-cost-to-merge";
import { BranchLeadTimeWaterfall } from "../branch-lead-time-waterfall";

const TERMINAL = "2026-08-01T12:00:00.000Z";
const OPENED = "2026-08-01T10:30:00.000Z";
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const THREE_HOURS_FIVE_MINUTES_MS = 11_100_000;
const LEAD_TIME_LABEL = BRANCH_METRIC_DICTIONARY[BranchMetricId.LeadTime].label;
const SELECT_PULL_REQUEST_DETAIL = "Select a pull request to see this.";

describe("Branch detail outcome presentation (ISS-6954/6955/6957/6958)", () => {
  it("titles the waterfall by its job, never the lead-time label", () => {
    renderScreen({ enabled: true });

    expect(screen.queryByText(LEAD_TIME_LABEL)).not.toBeInTheDocument();
    expect(screen.getByText("Outcome breakdown")).toBeInTheDocument();
  });

  it("still names the lead-time measurement on the waterfall with the flag off", () => {
    renderScreen({ enabled: false });

    expect(screen.getAllByText(LEAD_TIME_LABEL)).toHaveLength(1);
  });

  it("stops the trackless waterfall claiming a merged-outcome measurement", () => {
    renderWaterfall({ enabled: true, detail: tracklessClosedDetail() });

    expect(screen.getByText("Outcome breakdown")).toBeInTheDocument();
    expect(screen.queryByText(LEAD_TIME_LABEL)).not.toBeInTheDocument();
  });

  it("hard-codes the merged label on that same branch with the flag off", () => {
    renderWaterfall({ enabled: false, detail: tracklessClosedDetail() });

    expect(screen.getByText(LEAD_TIME_LABEL)).toBeInTheDocument();
  });

  it("drops the zero-seconds component from the waterfall total", () => {
    renderWaterfall({ enabled: true, detail: mergedTrackDetail() });

    expect(screen.getByText("2h · 25% idle")).toBeInTheDocument();
  });

  it("keeps the zero-seconds waterfall total with the flag off", () => {
    renderWaterfall({ enabled: false, detail: mergedTrackDetail() });

    expect(screen.getByText("120m 0s · 25% idle")).toBeInTheDocument();
  });

  it("preserves attribution-derived waterfall idle with the flag off", () => {
    renderWaterfall({
      enabled: false,
      detail: mergedTrackDetail({ idleTimeMs: unavailable() }),
    });

    expect(screen.getByText("120m 0s · 25% idle")).toBeInTheDocument();
    expect(
      screen.getAllByText("30m 0s", { selector: "b" }).length
    ).toBeGreaterThan(0);
    expect(
      screen.queryByText(BRANCH_OUTCOME_IDLE_UNAVAILABLE_SUMMARY, {
        exact: false,
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(BRANCH_OUTCOME_IDLE_UNAVAILABLE_FOOTNOTE)
    ).not.toBeInTheDocument();
  });

  it("gives the trackless waterfall the pull-request reason", () => {
    renderScreenWithoutPullRequest({ enabled: true });

    expect(screen.getAllByText(SELECT_PULL_REQUEST_DETAIL)).toHaveLength(1);
    expect(
      screen.queryByText(BRANCH_OUTCOME_EVIDENCE_ABSENT)
    ).not.toBeInTheDocument();
  });

  it("reports the PR-less waterfall as an evidence outage with the flag off", () => {
    renderScreenWithoutPullRequest({ enabled: false });

    expect(
      screen.getByText(BRANCH_OUTCOME_EVIDENCE_ABSENT)
    ).toBeInTheDocument();
  });

  it("keeps the evidence sentence when a pull request is selected", () => {
    renderWaterfall({ enabled: true, detail: tracklessClosedDetail() });

    expect(
      screen.getByText(BRANCH_OUTCOME_EVIDENCE_ABSENT)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(SELECT_PULL_REQUEST_DETAIL)
    ).not.toBeInTheDocument();
  });

  it("scales the Cost breakdown phase rows with the rest of the screen", () => {
    renderCostBreakdown({ enabled: true });

    expect(screen.getByText("3h 5m · $6.00 · 60%")).toBeInTheDocument();
    expect(screen.queryByText("185m 0s · $6.00 · 60%")).not.toBeInTheDocument();
  });

  it("leaves those phase rows in raw minutes with the flag off", () => {
    renderCostBreakdown({ enabled: false });

    expect(screen.getByText("185m 0s · $6.00 · 60%")).toBeInTheDocument();
  });

  it("preserves shipped cost clamping with the flag off", () => {
    renderCostBreakdown({
      enabled: false,
      detail: costBreakdownDetail({ buildCostUsd: -1 }),
    });

    expect(
      screen.queryByText(BRANCH_COST_BREAKDOWN_EVIDENCE_UNAVAILABLE)
    ).not.toBeInTheDocument();
    expect(screen.getByText("185m 0s · $0.00 · 0%")).toBeInTheDocument();
  });
});

function withFlag(enabled: boolean, children: ReactNode) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: enabled ? [BRANCH_DETAIL_METRIC_HONESTY_FLAG_KEY] : [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function renderScreen({ enabled }: { enabled: boolean }) {
  return withFlag(
    enabled,
    <BranchLeadTimeWaterfall detail={mergedTrackDetail()} />
  );
}

function renderWaterfall({
  enabled,
  detail,
}: {
  enabled: boolean;
  detail: ReturnType<typeof makeBranchDetail>;
}) {
  return withFlag(enabled, <BranchLeadTimeWaterfall detail={detail} />);
}

function renderScreenWithoutPullRequest({ enabled }: { enabled: boolean }) {
  return withFlag(
    enabled,
    <BranchLeadTimeWaterfall detail={prLessDetail(selectableCollection())} />
  );
}

function renderCostBreakdown({
  enabled,
  detail = costBreakdownDetail(),
}: {
  detail?: ReturnType<typeof makeBranchDetail>;
  enabled: boolean;
}) {
  return withFlag(enabled, <BranchCostToMerge detail={detail} />);
}

function mergedTrackDetail(
  overrides: { idleTimeMs?: BranchMetricResult<number> } = {}
) {
  return makeBranchDetail({
    selectedPullRequest: selectedPullRequest(GitHubPRState.Merged),
    canonicalMetrics: metrics({
      idleTimeMs: overrides.idleTimeMs,
      leadTimeMs: complete(TWO_HOURS_MS),
    }),
    phaseAttribution: attribution(),
  });
}

function tracklessClosedDetail() {
  return makeBranchDetail({
    selectedPullRequest: selectedPullRequest(GitHubPRState.Closed),
    canonicalMetrics: metrics({
      abandonmentTimeMs: complete(502_000),
      leadTimeMs: notApplicable(),
    }),
  });
}

function prLessDetail(
  associatedPullRequests: BranchAssociatedPullRequestCollection | undefined
) {
  return makeBranchDetail({
    associatedPullRequests,
    canonicalMetrics: metrics(),
    selectedPullRequest: null,
  });
}

function selectableCollection(): BranchAssociatedPullRequestCollection {
  return {
    items: [
      {
        id: "acme/web#42",
        repositoryFullName: "acme/web",
        number: 42,
        title: "Selectable PR",
        url: null,
        state: GitHubPRState.Open,
        isDraft: false,
        reviewDecision: null,
        openedAt: null,
        closedAt: null,
        mergedAt: null,
      },
    ],
    selectedId: null,
    selectionReason: BranchAssociatedPullRequestSelectionReason.Ambiguous,
    completeness: {
      state: BranchAssociatedPullRequestCompletenessState.Complete,
      reasons: [],
      provenance: BranchAssociatedPullRequestProvenance.PersistedCloud,
    },
  };
}

function selectedPullRequest(
  state: typeof GitHubPRState.Closed | typeof GitHubPRState.Merged
): BranchSelectedPullRequestDetail {
  return {
    id: "acme/web#42",
    repositoryFullName: "acme/web",
    number: 42,
    title: "Selected PR",
    url: "https://github.com/acme/web/pull/42",
    state,
    isDraft: false,
    reviewDecision: null,
    openedAt: OPENED,
    closedAt: state === GitHubPRState.Closed ? TERMINAL : null,
    mergedAt: state === GitHubPRState.Merged ? TERMINAL : null,
    body: null,
    headRefOid: null,
    mergeCommitSha: null,
    baseRefName: null,
    authorLogin: null,
    changedFiles: null,
    additions: null,
    deletions: null,
  };
}

function metrics(
  over: {
    abandonmentTimeMs?: BranchMetricResult<number>;
    idleTimeMs?: BranchMetricResult<number>;
    leadTimeMs?: BranchMetricResult<number>;
    locPerDollar?: BranchMetricResult<number>;
  } = {}
) {
  return {
    abandonmentTimeMs: over.abandonmentTimeMs ?? unavailable(),
    idleTimeMs: over.idleTimeMs ?? complete(30 * 60 * 1000),
    leadTimeMs: over.leadTimeMs ?? unavailable(),
    locPerDollar: over.locPerDollar ?? unavailable(),
    phaseCostUsd: {
      [BranchVisibleLifecyclePhase.Build]: unavailable(),
      [BranchVisibleLifecyclePhase.Review]: unavailable(),
      [BranchVisibleLifecyclePhase.Rework]: unavailable(),
    },
    totalCostUsd: unavailable(),
  };
}

function attribution(): BranchPhaseAttributionResult {
  const segments = [
    phaseSegment(BranchVisibleLifecyclePhase.Build, "10:00", "10:30"),
    phaseSegment(BranchVisibleLifecyclePhase.Review, "10:45", "11:15"),
    phaseSegment(BranchVisibleLifecyclePhase.Rework, "11:30", "12:00"),
  ];
  return {
    segments,
    rollups: Object.values(BranchVisibleLifecyclePhase).map((phase) => ({
      phase,
      estimatedCostUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: 0,
      sessionCount: 1,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: 3,
    },
  };
}

function phaseSegment(
  phase: BranchVisibleLifecyclePhase,
  start: string,
  end: string
) {
  return {
    sessionId: `${phase}-${start}`,
    sequence: 0,
    phase,
    startMs: Date.parse(`2026-08-01T${start}:00.000Z`),
    endMs: Date.parse(`2026-08-01T${end}:00.000Z`),
    estimatedCostUsd: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    evidenceIds: [],
  };
}

function costBreakdownDetail(overrides: { buildCostUsd?: number } = {}) {
  return makeBranchDetail({
    selectedPullRequest: selectedPullRequest(GitHubPRState.Merged),
    canonicalMetrics: {
      ...metrics(),
      phaseCostUsd: {
        [BranchVisibleLifecyclePhase.Build]: complete(
          overrides.buildCostUsd ?? 6
        ),
        [BranchVisibleLifecyclePhase.Review]: complete(3),
        [BranchVisibleLifecyclePhase.Rework]: complete(1),
      },
      totalCostUsd: complete(10),
    },
    phaseAttribution: phaseDurationAttribution(),
  });
}

function phaseDurationAttribution(): BranchPhaseAttributionResult {
  const durations: Record<BranchVisibleLifecyclePhase, number> = {
    [BranchVisibleLifecyclePhase.Build]: THREE_HOURS_FIVE_MINUTES_MS,
    [BranchVisibleLifecyclePhase.Review]: 30_000,
    [BranchVisibleLifecyclePhase.Rework]: 10_000,
  };
  return {
    segments: [],
    rollups: Object.values(BranchVisibleLifecyclePhase).map((phase) => ({
      phase,
      estimatedCostUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: durations[phase],
      sessionCount: 1,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: 10,
    },
  };
}

function complete(value: number): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.Complete, value };
}

function unavailable(): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.Unavailable, value: null };
}

function notApplicable(): BranchMetricResult<number> {
  return { state: BranchMetricAvailability.NotApplicable, value: null };
}
