import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { resolveAttributedBranchCost } from "@repo/api/src/types/branch-cost";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  type BranchPhaseAttributionResult,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  CostAvailability,
  deriveCostAvailability,
  formatCostLabel,
  getCostTooltip,
} from "@repo/app/agents/lib/cost-availability";
import {
  resolveTimelineCostEvidence,
  TimelineTraceEvidence,
} from "@repo/app/shared/components/sessions-timeline/pr-activity-timeline-evidence";
import {
  resolveSessionDurationWindow,
  resolveSessionWallClockLabel,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { phaseAttributionSegment } from "@repo/lib/branches/__tests__/branch-phase-attribution-fixture";
import { calculateBranchDetailMetrics } from "@repo/lib/branches/branch-detail-outcomes";
import { describe, expect, it } from "vitest";
import { makeBranchDetail as detailFixture } from "../../__tests__/branch-fixtures";

const NOW_MS = new Date("2026-08-04T18:05:00.000Z").getTime();

describe("ISS-4407 list-vs-detail / web-vs-desktop value parity", () => {
  it("Sessions list Duration equals the detail Properties headline for the same session (ISS-4631 class)", () => {
    const startedAt = "2026-06-10T08:00:00.000Z";
    const endedAt = "2026-06-10T11:33:00.000Z";
    const window = resolveSessionDurationWindow(
      SESSION_STATUS.INACTIVE,
      endedAt
    );
    const listLabel = resolveSessionWallClockLabel(startedAt, window, NOW_MS);
    const detailLabel = resolveSessionWallClockLabel(startedAt, window, NOW_MS);

    expect(listLabel).toBe("3h 33m");
    expect(listLabel).toBe(detailLabel);
    expect(listLabel).not.toBe("170h 30m");
  });

  it("Duration is identical whether the surface passes Date objects (web) or ISO strings (desktop)", () => {
    const startIso = "2026-06-10T08:00:00.000Z";
    const endIso = "2026-06-10T09:30:00.000Z";
    const webLabel = resolveSessionWallClockLabel(
      new Date(startIso),
      resolveSessionDurationWindow(SESSION_STATUS.INACTIVE, new Date(endIso)),
      NOW_MS
    );
    const desktopLabel = resolveSessionWallClockLabel(
      startIso,
      resolveSessionDurationWindow(SESSION_STATUS.INACTIVE, endIso),
      NOW_MS
    );

    expect(webLabel).not.toBeNull();
    expect(webLabel).toBe(desktopLabel);
  });
});

describe("ISS-4407 UX-state distinctness (true-zero vs unavailable vs no-usage)", () => {
  it("keeps a real priced cost, worked-but-unpriced, and never-ran as three DISTINCT states, not one collapsed empty", () => {
    const priced = deriveCostAvailability({
      estimatedCost: 4.82,
      turns: 5,
      inputTokens: 100,
      outputTokens: 50,
    });
    const unpriced = deriveCostAvailability({
      estimatedCost: 0,
      turns: 5,
      inputTokens: 100,
      outputTokens: 50,
      model: "some-unpriced-model",
      billingMode: "api",
    });
    const neverRan = deriveCostAvailability({
      estimatedCost: 0,
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
    });

    expect(priced).toBe(CostAvailability.Available);
    expect(unpriced).toBe(CostAvailability.Unavailable);
    expect(neverRan).toBe(CostAvailability.NoUsage);

    expect(formatCostLabel(priced, 4.82)).toBe("$4.82");
    expect(formatCostLabel(unpriced, 0)).toBe("—");
    expect(formatCostLabel(neverRan, 0)).toBe("—");

    expect(getCostTooltip(unpriced)).not.toBeNull();
    expect(getCostTooltip(neverRan)).toBeNull();
    expect(getCostTooltip(unpriced)).not.toBe(getCostTooltip(neverRan));
  });
});

describe("ISS-6949 Branch-detail cost reconciliation (card total vs Sessions timeline)", () => {
  it("card total equals the timeline's authoritative cost when the rows reconcile", () => {
    const detail = costDetail({ attributedCostUsd: 24 });
    const metrics = detailMetrics(detail, reconcilingAttribution(24));

    expect(metrics.totalCostUsd.value).toBe(
      resolveAttributedBranchCost(detail)
    );
    expect(metrics.totalCostUsd.state).toBe(BranchMetricAvailability.Complete);
    expect(metrics.phaseCostUsd.build.state).toBe(
      BranchMetricAvailability.Complete
    );
  });

  it("card total equals the timeline's authoritative cost when the rows do NOT", () => {
    const detail = costDetail({ attributedCostUsd: 24 });
    const metrics = detailMetrics(detail, reconcilingAttribution(8));

    expect(metrics.totalCostUsd.value).toBe(
      resolveAttributedBranchCost(detail)
    );
    expect(metrics.totalCostUsd.value).not.toBe(8);
    expect(metrics.phaseCostUsd.build.state).toBe(
      BranchMetricAvailability.Partial
    );
  });

  it("declines rather than presenting the rollup residue when no attributed cost exists", () => {
    const detail = costDetail({ attributedCostUsd: null });
    const metrics = detailMetrics(detail, reconcilingAttribution(8));

    expect(resolveAttributedBranchCost(detail)).toBeNull();
    expect(metrics.totalCostUsd.state).toBe(
      BranchMetricAvailability.Unavailable
    );
    expect(metrics.locPerDollar.state).toBe(
      BranchMetricAvailability.Unavailable
    );
  });

  it("keeps a genuinely unpriced Branch readable as zero, not unavailable", () => {
    const detail = costDetail({ attributedCostUsd: null });
    const metrics = detailMetrics(detail, reconcilingAttribution(0));

    expect(metrics.totalCostUsd.value).toBe(0);
    expect(metrics.totalCostUsd.state).toBe(BranchMetricAvailability.Complete);
  });

  it("falls back to the legacy replicated total when the producer sends no attributed field", () => {
    const detail = detailFixture({ estimatedCostUsd: 12 });
    const metrics = detailMetrics(detail, reconcilingAttribution(8));

    expect(resolveAttributedBranchCost(detail)).toBe(12);
    expect(metrics.totalCostUsd.value).toBe(12);
  });

  it.each([
    ["rows reconcile", 24],
    ["rows under-attribute", 8],
    ["rows over-attribute", 40],
  ])(
    "the card total is the timeline's authoritative figure when %s",
    (_label, rollupCostUsd) => {
      const detail = costDetail({ attributedCostUsd: 24 });
      const metrics = detailMetrics(
        detail,
        reconcilingAttribution(rollupCostUsd)
      );

      expect(metrics.totalCostUsd.value).toBe(
        resolveAttributedBranchCost(detail)
      );
      expect(metrics.totalCostUsd.value).not.toBe(
        rollupCostUsd === 24 ? -1 : rollupCostUsd
      );
    }
  );

  it("documents the timeline's own charted fallback as the boundary of this parity", () => {
    const authoritative = resolveTimelineCostEvidence({
      authoritativeCostUsd: 24,
      chartableCostUsd: 8,
      sourceCostUnpriced: false,
      timingIncomplete: false,
      traceEvidence: TimelineTraceEvidence.Complete,
    });
    const charted = resolveTimelineCostEvidence({
      authoritativeCostUsd: 24,
      chartableCostUsd: 8,
      sourceCostUnpriced: false,
      timingIncomplete: true,
      traceEvidence: TimelineTraceEvidence.Complete,
    });

    expect(authoritative.value).toBe(24);
    expect(charted.value).toBe(8);
    expect(charted.incomplete).toBe(true);
  });
});

function detailMetrics(
  detail: BranchPageDetail,
  phaseAttribution: BranchPhaseAttributionResult
) {
  return calculateBranchDetailMetrics({
    attributedCostUsd: resolveAttributedBranchCost(detail),
    phaseAttribution,
    selectedCycle: null,
    selectedPrAdditions: 100,
    selectedPrDeletions: 0,
    selectedPrLocComplete: true,
  });
}

function costDetail(cost: {
  attributedCostUsd: number | null;
}): BranchPageDetail {
  return detailFixture({ estimatedCostUsd: 48, ...cost });
}

function reconcilingAttribution(costUsd: number): BranchPhaseAttributionResult {
  return {
    segments: [
      phaseAttributionSegment({
        sessionId: "s1",
        phase: BranchVisibleLifecyclePhase.Build,
        startMs: 0,
        endMs: 1,
        estimatedCostUsd: costUsd,
      }),
    ],
    rollups: Object.values(BranchVisibleLifecyclePhase).map((phase) => ({
      phase,
      estimatedCostUsd:
        phase === BranchVisibleLifecyclePhase.Build ? costUsd : 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      durationMs: 0,
      sessionCount: 1,
    })),
    coverage: {
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: costUsd,
    },
  };
}
