import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import {
  buildSessionSummaryDeltas,
  type SessionSummaryDeltas,
} from "@repo/app/agents/lib/session-summary-deltas";
import { NO_COMPARISON_LABEL } from "@repo/app/insights/components/kpi-delta-placeholder";
import { KPI_NOT_COMPUTED_REASON } from "@repo/app/insights/lib/kpi-no-comparison-copy";
import { WithUnifiedDeltaPill } from "@repo/app/shared/feature-flags/metric-delta-treatment-fixtures";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import {
  DELTA_SENTIMENT_CAPTION,
  DeltaSentiment,
  MetricPolarity,
} from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  PRS_SHIPPED_METRIC_CARD_LABEL,
  SESSIONS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const SESSIONS_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 12,
};

const DELTA_CHIP = "metric-delta-chip";
const DELTA_PLACEHOLDER = "kpi-delta-placeholder";
const NO_PRIOR_PERIOD = "No prior period";

function usageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 42,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    mergedLocPerDollar: 3.5,
    mergedPrCount: 7,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 42,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 12,
    viewerScope: AgentSessionViewerScope.Organization,
    ...overrides,
  };
}

function prsShippedDeltas(
  overrides: Partial<SessionSummaryDeltas> = {}
): SessionSummaryDeltas {
  return {
    deliveryCompared: true,
    label: "WoW",
    prsShipped: { delta: 25, deltaPolarity: MetricPolarity.HigherIsBetter },
    ...overrides,
  };
}

const DELIVERY_COMPARED_NO_ENTRY: SessionSummaryDeltas = {
  deliveryCompared: true,
  label: "WoW",
};

function cardFor(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card found for "${label}"`);
  }
  return card;
}

describe("PRs Shipped delta chip (FEA-4202)", () => {
  it("renders the movement, its direction and its cadence caption", () => {
    render(
      <WithUnifiedDeltaPill>
        <SessionsSummaryCards
          deltas={prsShippedDeltas()}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={usageFixture()}
        />
      </WithUnifiedDeltaPill>
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    const chip = within(card).getByTestId(DELTA_CHIP);
    expect(chip).toHaveTextContent("+25%");
    expect(chip).toHaveClass("text-success");
    expect(chip.querySelector("svg.lucide-trending-up")).not.toBeNull();
    expect(
      within(card).queryByText(
        String(DELTA_SENTIMENT_CAPTION[DeltaSentiment.Improvement])
      )
    ).toBeNull();
    expect(within(card).getByText("WoW")).toBeInTheDocument();
    expect(within(card).getByText("7")).toBeInTheDocument();
  });

  it("grades a fall as a regression by tone, on the same card", () => {
    render(
      <WithUnifiedDeltaPill>
        <SessionsSummaryCards
          deltas={prsShippedDeltas({
            prsShipped: {
              delta: -30,
              deltaPolarity: MetricPolarity.HigherIsBetter,
            },
          })}
          isLoading={false}
          matchingTotal={SESSIONS_TOTAL}
          usage={usageFixture()}
        />
      </WithUnifiedDeltaPill>
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    const chip = within(card).getByTestId(DELTA_CHIP);
    expect(chip).toHaveTextContent("-30%");
    expect(chip).toHaveClass("text-destructive");
    expect(chip.querySelector("svg.lucide-trending-down")).not.toBeNull();
    expect(
      within(card).queryByText(
        String(DELTA_SENTIMENT_CAPTION[DeltaSentiment.Regression])
      )
    ).toBeNull();
  });

  it("shows no chip when signed out, even with a delta in hand", () => {
    render(
      <SessionsSummaryCards
        authenticated={false}
        deltas={prsShippedDeltas()}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).queryByText("+25%")).not.toBeInTheDocument();
    expect(within(card).getByText("No data")).toBeInTheDocument();
  });

  it("shows no chip on a failed read", () => {
    render(
      <SessionsSummaryCards
        deltas={prsShippedDeltas()}
        isError
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).getByText("Unavailable")).toBeInTheDocument();
  });

  // biome-ignore lint/suspicious/noSkippedTests: quarantined per operator ruling 2026-10-27, enabled-arm regression from #9178, tracked by ISS-13143.
  it.skip("shows no chip when the value itself is unavailable", () => {
    render(
      <SessionsSummaryCards
        deltas={prsShippedDeltas()}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture({ mergedPrCount: null })}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).getByText("—")).toBeInTheDocument();
  });

  it("shows no chip on the All range, whose label is null", () => {
    render(
      <SessionsSummaryCards
        deltas={prsShippedDeltas({ label: null })}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).queryByText("+25%")).not.toBeInTheDocument();
  });

  it("says 'no comparison', never 'no prior period', when the prior window shipped nothing", () => {
    render(
      <SessionsSummaryCards
        deltas={DELIVERY_COMPARED_NO_ENTRY}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).getByTestId(DELTA_PLACEHOLDER)).toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).not.toBeInTheDocument();
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).getByText("7")).toBeInTheDocument();
    expect(
      within(card).getByText(`. ${NO_COMPARISON_LABEL}`)
    ).toBeInTheDocument();
    expect(
      within(card).queryByText(`. ${KPI_NOT_COMPUTED_REASON}`)
    ).not.toBeInTheDocument();
  });

  it("says 'no comparison' when the movement exceeded the display ceiling", () => {
    const overCeiling = buildSessionSummaryDeltas({
      comparisonV2Enabled: true,
      current: usageFixture({
        comparison: {
          priorStartDate: "2026-07-25T00:00:00.000Z",
          priorEndDate: "2026-07-31T23:59:59.999Z",
          deltas: { sessions: 20 },
        },
        mergedPrCount: 12,
      }),
      dateRange: "7d",
    });
    expect(overCeiling.prsShipped).toBeUndefined();
    expect(overCeiling.label).toBe("WoW");

    render(
      <SessionsSummaryCards
        deltas={overCeiling}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture({ mergedPrCount: 12 })}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).getByTestId(DELTA_PLACEHOLDER)).toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).not.toBeInTheDocument();
    expect(within(card).getByText("12")).toBeInTheDocument();
  });

  it("shows no placeholder on the dashed branches", () => {
    render(
      <SessionsSummaryCards
        authenticated={false}
        deltas={DELIVERY_COMPARED_NO_ENTRY}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(
      within(card).queryByTestId(DELTA_PLACEHOLDER)
    ).not.toBeInTheDocument();
  });

  it("renders neither chip nor placeholder on a host that does not compare", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).not.toBeInTheDocument();
    expect(
      within(card).queryByTestId(DELTA_PLACEHOLDER)
    ).not.toBeInTheDocument();
  });
});

describe("LOC / $ carries no comparison (FEA-4202 / ISS-6398)", () => {
  it("never renders a chip, and explains the absence as never-computed", () => {
    render(
      <SessionsSummaryCards
        deltas={prsShippedDeltas()}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    const card = cardFor(LOC_PER_DOLLAR_LABEL);
    expect(within(card).queryByTestId(DELTA_CHIP)).not.toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).not.toBeInTheDocument();
    expect(within(card).getByTestId(DELTA_PLACEHOLDER)).toBeInTheDocument();
    expect(
      within(card).getByText(`. ${KPI_NOT_COMPUTED_REASON}`)
    ).toBeInTheDocument();
    expect(
      within(card).queryByText(`. ${NO_COMPARISON_LABEL}`)
    ).not.toBeInTheDocument();
    expect(within(card).getByText("3.50")).toBeInTheDocument();
  });

  it("sits beside a PRs Shipped card that does carry a chip", () => {
    render(
      <SessionsSummaryCards
        deltas={prsShippedDeltas()}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture()}
      />
    );

    expect(
      within(cardFor(PRS_SHIPPED_METRIC_CARD_LABEL)).getByTestId(DELTA_CHIP)
    ).toHaveTextContent("+25%");
    expect(
      within(cardFor(LOC_PER_DOLLAR_LABEL)).queryByTestId(DELTA_CHIP)
    ).not.toBeInTheDocument();
  });
});

describe("delivery pair is gated on the rollout flag (FEA-4202)", () => {
  function deltasForFlag(comparisonV2Enabled: boolean): SessionSummaryDeltas {
    return buildSessionSummaryDeltas({
      comparisonV2Enabled,
      current: usageFixture({
        comparison: {
          priorStartDate: "2026-07-25T00:00:00.000Z",
          priorEndDate: "2026-07-31T23:59:59.999Z",
          deltas: { prsShipped: 75, sessions: 20 },
        },
        mergedPrCount: 7,
      }),
      dateRange: "7d",
    });
  }

  function renderForFlag(comparisonV2Enabled: boolean) {
    render(
      <SessionsSummaryCards
        deltas={deltasForFlag(comparisonV2Enabled)}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture({ mergedPrCount: 7 })}
      />
    );
  }

  it("renders the PRs Shipped chip once the flag is on (positive control)", () => {
    renderForFlag(true);

    const card = cardFor(PRS_SHIPPED_METRIC_CARD_LABEL);
    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent("+75%");
    expect(within(card).getByText("7")).toBeInTheDocument();
  });

  it("renders the LOC / $ placeholder once the flag is on (positive control)", () => {
    renderForFlag(true);

    const card = cardFor(LOC_PER_DOLLAR_LABEL);
    expect(within(card).getByTestId(DELTA_PLACEHOLDER)).toBeInTheDocument();
    expect(
      within(card).getByText(`. ${KPI_NOT_COMPUTED_REASON}`)
    ).toBeInTheDocument();
  });

  it("switches that caption to the cadence once the flag is on (positive control)", () => {
    renderForFlag(true);

    const card = cardFor(SESSIONS_METRIC_CARD_LABEL);
    expect(within(card).getByText("WoW")).toBeInTheDocument();
    expect(
      within(card).queryByText("vs. prior 7 days")
    ).not.toBeInTheDocument();
  });
});
