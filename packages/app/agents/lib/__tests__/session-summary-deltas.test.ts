import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import type { AgentSessionUsageComparisonDeltas } from "@repo/api/src/types/agent-session-usage-comparison";
import {
  buildSessionSummaryDeltas,
  isSessionComparisonPending,
  sessionPriorWindowLabel,
  shouldSuppressSessionComparison,
} from "@repo/app/agents/lib/session-summary-deltas";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { describe, expect, it } from "vitest";

function usage(
  overrides: Partial<AgentSessionUsageSummary>
): AgentSessionUsageSummary {
  return {
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 0,
    viewerScope: "org",
    ...overrides,
  } as AgentSessionUsageSummary;
}

function compared(
  deltas: AgentSessionUsageComparisonDeltas,
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return usage({
    ...overrides,
    comparison: {
      priorStartDate: "2026-07-25T00:00:00.000Z",
      priorEndDate: "2026-07-31T23:59:59.999Z",
      deltas,
    },
  });
}

describe("buildSessionSummaryDeltas (ISS-5315 / ISS-5809)", () => {
  it("grades a session-count rise as an improvement and token volume as neutral", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ sessions: 20, tokens: 100 }),
      dateRange: "30d",
    });

    expect(deltas?.label).toBe("vs. prior 30 days");
    expect(deltas?.sessions).toEqual({
      delta: 20,
      deltaPolarity: MetricPolarity.HigherIsBetter,
    });
    expect(deltas?.tokens).toEqual({
      delta: 100,
      deltaPolarity: MetricPolarity.Neutral,
    });
  });

  it("grades spend lower-is-better on the basis the Cost card renders", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ totalCost: -50 }),
      dateRange: "30d",
    });

    expect(deltas?.totalCost).toEqual({
      delta: -50,
      deltaPolarity: MetricPolarity.LowerIsBetter,
    });
  });

  it("emits no cost movement for a basis the producer did not compare", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ sessions: 20 }),
      dateRange: "30d",
    });

    expect(deltas?.sessions).toBeDefined();
    expect(deltas?.totalCost).toBeUndefined();
  });

  it("makes no comparison for an unbounded range, but still declares the surface compares", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ sessions: 20, tokens: 100 }),
      dateRange: "all",
    });
    expect(deltas.label).toBeNull();
    expect(deltas.sessions).toBeUndefined();
    expect(deltas.tokens).toBeUndefined();
  });

  it("makes no comparison when the response carries none", () => {
    const deltas = buildSessionSummaryDeltas({
      current: usage({ totalSessions: 120 }),
      dateRange: "7d",
    });
    expect(deltas.sessions).toBeUndefined();
    expect(deltas.tokens).toBeUndefined();
    expect(deltas.totalCost).toBeUndefined();
    expect(deltas.label).toBe("vs. prior 7 days");
  });

  it("makes no comparison before the read has landed at all", () => {
    const deltas = buildSessionSummaryDeltas({
      current: undefined,
      dateRange: "7d",
    });
    expect(deltas.sessions).toBeUndefined();
    expect(deltas.label).toBe("vs. prior 7 days");
  });

  it("makes no comparison while the caller reports the figures may be stale", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ sessions: 20, tokens: 100 }),
      dateRange: "7d",
      suppressed: true,
    });
    expect(deltas.sessions).toBeUndefined();
    expect(deltas.tokens).toBeUndefined();
  });

  it("omits a card the producer declined to compare, without suppressing the row", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ tokens: 100 }),
      dateRange: "7d",
    });

    expect(deltas.sessions).toBeUndefined();
    expect(deltas.tokens?.delta).toBe(100);
  });

  it("reports a genuine flat period as 0%, not as an absent comparison", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ sessions: 0 }),
      dateRange: "7d",
    });
    expect(deltas?.sessions?.delta).toBe(0);
  });

  it("declares delivery participation from the gate, on every return path", () => {
    expect(
      buildSessionSummaryDeltas({
        current: compared({ sessions: 20 }),
        dateRange: "7d",
      }).deliveryCompared
    ).toBe(false);
    expect(
      buildSessionSummaryDeltas({
        comparisonV2Enabled: true,
        current: compared({ sessions: 20 }),
        dateRange: "7d",
      }).deliveryCompared
    ).toBe(true);
    expect(
      buildSessionSummaryDeltas({
        comparisonV2Enabled: true,
        current: undefined,
        dateRange: "all",
      }).deliveryCompared
    ).toBe(true);
    expect(
      buildSessionSummaryDeltas({
        comparisonV2Enabled: true,
        current: usage({ totalSessions: 120 }),
        dateRange: "7d",
      }).deliveryCompared
    ).toBe(true);
    expect(
      buildSessionSummaryDeltas({
        comparisonV2Enabled: true,
        current: usage({ totalSessions: 120 }),
        dateRange: "7d",
        suppressed: true,
      }).deliveryCompared
    ).toBe(true);
  });

  it("ignores a compared metric this build does not know", () => {
    const skewed: AgentSessionUsageComparisonDeltas & Record<string, number> = {
      sessions: 20,
      futureMetric: 99,
    };
    const deltas = buildSessionSummaryDeltas({
      current: compared(skewed),
      dateRange: "7d",
    });

    expect(deltas.sessions?.delta).toBe(20);
    expect(Object.keys(deltas)).not.toContain("futureMetric");
  });
});

describe("shouldSuppressSessionComparison (ISS-5809)", () => {
  const settled = {
    isPending: false,
    isLoading: false,
    isError: false,
    isPlaceholderData: false,
    isFetching: false,
  };

  it("renders the comparison only once the read has settled", () => {
    expect(shouldSuppressSessionComparison(settled)).toBe(false);
  });

  it("suppresses while loading, so no chip grades figures that are not there yet", () => {
    expect(
      shouldSuppressSessionComparison({ ...settled, isLoading: true })
    ).toBe(true);
  });

  it("suppresses on error, rather than chipping a stale last-good response", () => {
    expect(shouldSuppressSessionComparison({ ...settled, isError: true })).toBe(
      true
    );
  });

  it("suppresses placeholder data — the previous scope's figures, not this one's", () => {
    expect(
      shouldSuppressSessionComparison({ ...settled, isPlaceholderData: true })
    ).toBe(true);
  });

  it("suppresses mid-refetch, when the figures and the comparison may disagree", () => {
    expect(
      shouldSuppressSessionComparison({ ...settled, isFetching: true })
    ).toBe(true);
  });

  it("suppresses a pending read, which a warm cache reports as settled", () => {
    expect(
      shouldSuppressSessionComparison({ ...settled, isPending: true })
    ).toBe(true);
  });

  describe("with the honest-loading gate on", () => {
    it("keeps a comparison through a plain revalidation", () => {
      expect(
        shouldSuppressSessionComparison({ ...settled, isFetching: true }, true)
      ).toBe(false);
    });

    it("still suppresses loading, error and placeholder data", () => {
      expect(
        shouldSuppressSessionComparison({ ...settled, isLoading: true }, true)
      ).toBe(true);
      expect(
        shouldSuppressSessionComparison({ ...settled, isError: true }, true)
      ).toBe(true);
      expect(
        shouldSuppressSessionComparison(
          { ...settled, isFetching: true, isPlaceholderData: true },
          true
        )
      ).toBe(true);
    });

    it("still suppresses a read the restore gate holds closed", () => {
      expect(
        shouldSuppressSessionComparison({ ...settled, isPending: true }, true)
      ).toBe(true);
    });
  });
});

describe("isSessionComparisonPending (ISS-7422)", () => {
  const settled = {
    isPending: false,
    isLoading: false,
    isError: false,
    isPlaceholderData: false,
    isFetching: false,
  };

  it("is not pending once the read has settled", () => {
    expect(isSessionComparisonPending(settled)).toBe(false);
  });

  it("is pending while loading, refetching, or on placeholder data", () => {
    expect(isSessionComparisonPending({ ...settled, isLoading: true })).toBe(
      true
    );
    expect(isSessionComparisonPending({ ...settled, isFetching: true })).toBe(
      true
    );
    expect(
      isSessionComparisonPending({ ...settled, isPlaceholderData: true })
    ).toBe(true);
  });

  it("is not pending on an errored read, even one still fetching", () => {
    expect(isSessionComparisonPending({ ...settled, isError: true })).toBe(
      false
    );
    expect(
      isSessionComparisonPending({
        ...settled,
        isError: true,
        isFetching: true,
      })
    ).toBe(false);
    expect(shouldSuppressSessionComparison({ ...settled, isError: true })).toBe(
      true
    );
  });

  it("is pending while the restore gate holds the read closed", () => {
    expect(isSessionComparisonPending({ ...settled, isPending: true })).toBe(
      true
    );
  });
});

describe("period-over-period cadence captions (FEA-4202)", () => {
  it("captions each bounded range with its cadence", () => {
    expect(sessionPriorWindowLabel("7d", true)).toBe("WoW");
    expect(sessionPriorWindowLabel("30d", true)).toBe("MoM");
    expect(sessionPriorWindowLabel("90d", true)).toBe("QoQ");
  });

  it("still has no caption for an unbounded range", () => {
    expect(sessionPriorWindowLabel("all", true)).toBeNull();
    expect(sessionPriorWindowLabel("all")).toBeNull();
  });

  it("keeps the ISS-5315 wording while the gate is off", () => {
    expect(sessionPriorWindowLabel("7d")).toBe("vs. prior 7 days");
    expect(sessionPriorWindowLabel("7d", false)).toBe("vs. prior 7 days");
    expect(sessionPriorWindowLabel("30d")).toBe("vs. prior 30 days");
  });
});

describe("PRs Shipped comparison (FEA-4202)", () => {
  it("grades more merged PRs as an improvement, captioned with the cadence", () => {
    const deltas = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: compared({ prsShipped: 25, sessions: 20 }),
      dateRange: "7d",
    });

    expect(deltas.label).toBe("WoW");
    expect(deltas.prsShipped).toEqual({
      delta: 25,
      deltaPolarity: MetricPolarity.HigherIsBetter,
    });
  });

  it("grades a fall as a real negative movement, not an absent one", () => {
    const deltas = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: compared({ prsShipped: -20 }),
      dateRange: "30d",
    });

    expect(deltas.prsShipped).toEqual({
      delta: -20,
      deltaPolarity: MetricPolarity.HigherIsBetter,
    });
  });

  it("declines when the producer emitted no merged-PR movement", () => {
    const deltas = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: compared({ sessions: 20 }),
      dateRange: "7d",
    });

    expect(deltas.prsShipped).toBeUndefined();
    expect(deltas.label).toBe("WoW");
  });

  it("makes no comparison on the unbounded range", () => {
    const deltas = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: compared({ prsShipped: 25 }),
      dateRange: "all",
    });

    expect(deltas.label).toBeNull();
    expect(deltas.prsShipped).toBeUndefined();
  });

  it("emits no chip while the gate is off, even with a movement in hand", () => {
    const deltas = buildSessionSummaryDeltas({
      current: compared({ prsShipped: 25, sessions: 20 }),
      dateRange: "7d",
    });

    expect(deltas.prsShipped).toBeUndefined();
    expect(deltas.sessions?.delta).toBe(20);
  });

  it("emits no LOC/$ comparison", () => {
    const deltas = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: compared(
        { prsShipped: 25 },
        { mergedLocPerDollar: 400, mergedPrCount: 10 }
      ),
      dateRange: "7d",
    });

    expect(Object.keys(deltas)).not.toContain("locPerDollar");
    expect(deltas.prsShipped?.delta).toBe(25);
  });
});
