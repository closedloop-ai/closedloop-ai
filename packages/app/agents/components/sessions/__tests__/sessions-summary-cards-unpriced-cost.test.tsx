import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { TOTAL_ESTIMATED_COST_ALIAS_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import type { SessionSummaryDeltas } from "@repo/app/agents/lib/session-summary-deltas";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SESSIONS_COST_NO_COST_RECORDED_DETAIL } from "../cost-metric-card";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import {
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
} from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const FABRICATED_ZERO = "$0";
const IF_BILLED_TO_API_PATTERN = /\+\$\d[\d,]* if billed to API/;
const LOCAL_FALLBACK_DETAIL = "From local history";
const NO_PRIOR_PERIOD_TEXT = "No prior period";
const TILES_SHOWING_NO_PRIOR_PERIOD = 1;
const SESSIONS_DELTA_TEXT = "+12%";
const COST_DELTA_TEXT = "-40%";
const NO_VALUE_GLYPH = "—";
const ALWAYS_AVAILABLE_TILE_LABELS = [
  SESSIONS_METRIC_CARD_LABEL,
  TOTAL_TOKENS_METRIC_CARD_LABEL,
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
] as const;

const UNPRICED_COHORT_DELTAS: SessionSummaryDeltas = {
  label: "vs. prior 30 days",
  sessions: { delta: 12, deltaPolarity: MetricPolarity.HigherIsBetter },
  totalCost: { delta: -40, deltaPolarity: MetricPolarity.LowerIsBetter },
};

function unpricedCohortFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 6535,
      totalInputTokens: 620_000_000,
      totalOutputTokens: 640_000_000,
      totalEstimatedCost: 0,
      subscriptionEstimatedCost: 0,
      apiEstimatedCost: 0,
      ...overrides,
    }
  );
}

const UNPRICED_COHORT_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 6535,
};

describe("SessionsSummaryCards — uncomputable cost (ISS-5401)", () => {
  it("dashes the Cost tile, and says why, when a token-consuming cohort priced nothing", () => {
    render(
      <SessionsSummaryCards isLoading={false} usage={unpricedCohortFixture()} />
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.getByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeInTheDocument();
  });

  it("keeps a genuine $0 for a cohort that consumed nothing", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalSessions: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
        })}
      />
    );

    expect(screen.getByText(FABRICATED_ZERO)).toBeInTheDocument();
    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
  });

  it("keeps the real subtotal for a partially-priced cohort", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalEstimatedCost: 30,
          apiEstimatedCost: 30,
        })}
      />
    );

    expect(screen.getByText("$30")).toBeInTheDocument();
    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
  });

  it("dashes a subscription-covered cohort that priced nothing, the branch the $70 case never reaches", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          subscriptionEstimatedCost: 0,
          meteredEstimatedCost: 0,
          unknownEstimatedCost: 0,
        })}
      />
    );

    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.getByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeInTheDocument();
    expect(screen.queryByText(IF_BILLED_TO_API_PATTERN)).toBeNull();
  });

  it("headlines the real spend of a fully subscription-covered cohort, not a zero", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalEstimatedCost: 70,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    expect(screen.getByText("$70")).toBeInTheDocument();
    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
  });

  it("counts cached tokens as usage that should have been priced", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCacheReadTokens: 4_000_000,
        })}
      />
    );

    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.getByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeInTheDocument();
  });

  it("refuses the unpriced reason when a version-skewed producer sends money in one figure only", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalEstimatedCost: undefined as unknown as number,
          unknownEstimatedCost: 12,
        })}
      />
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
  });

  it("will not call a cohort unpriced while its grand total is unreadable", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalEstimatedCost: null as unknown as number,
        })}
      />
    );

    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
  });

  it("will not spend a corrupt token counter on a confident $0", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          totalInputTokens: -1,
          totalOutputTokens: 0,
        })}
      />
    );

    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.getByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeInTheDocument();
  });

  it("leaves the loading tile skeletoned rather than captioning a dash it has no payload for", () => {
    render(<SessionsSummaryCards isLoading usage={undefined} />);

    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
  });

  it("ignores a null cost figure on the wire when a sibling figure carries real money", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          apiEstimatedCost: null as unknown as number,
          totalEstimatedCost: 70,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    expect(
      screen.queryByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeNull();
    expect(screen.getByText("$70")).toBeInTheDocument();
  });

  it("composes the reason onto the local-history provenance instead of replacing it", () => {
    render(
      <SessionsSummaryCards
        isError
        isLoading={false}
        localUsage={unpricedCohortFixture()}
        usage={undefined}
      />
    );

    expect(
      screen.getByText(
        `${LOCAL_FALLBACK_DETAIL} · ${SESSIONS_COST_NO_COST_RECORDED_DETAIL}`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
  });

  it("drops the period-delta chip rather than grading a movement in a value it withheld", () => {
    render(
      <SessionsSummaryCards
        deltas={UNPRICED_COHORT_DELTAS}
        isLoading={false}
        matchingTotal={UNPRICED_COHORT_TOTAL}
        usage={unpricedCohortFixture()}
      />
    );

    expect(screen.getByText(SESSIONS_DELTA_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(COST_DELTA_TEXT)).toBeNull();
    expect(screen.getAllByText(NO_PRIOR_PERIOD_TEXT).length).toBe(
      TILES_SHOWING_NO_PRIOR_PERIOD
    );
  });

  it("drops the chip when the headline dashes for a reason no withhold flag names", () => {
    render(
      <SessionsSummaryCards
        deltas={UNPRICED_COHORT_DELTAS}
        isLoading={false}
        matchingTotal={UNPRICED_COHORT_TOTAL}
        usage={unpricedCohortFixture({
          apiEstimatedCost: 70,
          totalEstimatedCost: null as unknown as number,
          subscriptionEstimatedCost: 70,
        })}
      />
    );

    expect(screen.queryByText(COST_DELTA_TEXT)).toBeNull();
    expect(screen.getAllByText(NO_PRIOR_PERIOD_TEXT).length).toBe(
      TILES_SHOWING_NO_PRIOR_PERIOD
    );
    expect(screen.getByText(SESSIONS_DELTA_TEXT)).toBeInTheDocument();
  });

  it("drops the chip on the pre-existing Unknown-facet dash too, not only the new one", () => {
    render(
      <SessionsSummaryCards
        costUnknownActive
        deltas={UNPRICED_COHORT_DELTAS}
        isLoading={false}
        matchingTotal={UNPRICED_COHORT_TOTAL}
        usage={unpricedCohortFixture({
          totalEstimatedCost: 30,
          apiEstimatedCost: 30,
        })}
      />
    );

    expect(screen.queryByText(COST_DELTA_TEXT)).toBeNull();
    expect(screen.getAllByText(NO_PRIOR_PERIOD_TEXT).length).toBe(
      TILES_SHOWING_NO_PRIOR_PERIOD
    );
  });
});

describe("SessionsSummaryCards — one failed read, one dash treatment (ISS-5401)", () => {
  it("renders the Sessions, Total tokens and Cost dashes in the same weight and colour", () => {
    render(
      <SessionsSummaryCards isError isLoading={false} usage={undefined} />
    );

    for (const label of ALWAYS_AVAILABLE_TILE_LABELS) {
      const title = screen
        .getByText(label, { exact: true })
        .closest('[data-slot="card-header"]')
        ?.querySelector('[data-slot="card-title"]');

      expect(title?.textContent).toBe(NO_VALUE_GLYPH);
      expect(title?.className).toContain("text-muted-foreground");
      expect(title?.className).toContain("font-normal");
      expect(title?.className).not.toContain("font-semibold");
    }
  });
});

describe("SessionsSummaryCards — uncomputable cost, fully split (ISS-5401)", () => {
  it("dashes with the pricing reason rather than the billing-split disclosure", () => {
    render(
      <SessionsSummaryCards
        isLoading={false}
        usage={unpricedCohortFixture({
          meteredEstimatedCost: 0,
          unknownEstimatedCost: 0,
        })}
      />
    );

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText(FABRICATED_ZERO)).toBeNull();
    expect(
      screen.getByText(SESSIONS_COST_NO_COST_RECORDED_DETAIL)
    ).toBeInTheDocument();
  });
});
