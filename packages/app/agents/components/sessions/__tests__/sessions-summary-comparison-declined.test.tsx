import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import type { AgentSessionUsageComparisonDeltas } from "@repo/api/src/types/agent-session-usage-comparison";
import {
  buildSessionSummaryDeltas,
  type SessionSummaryDeltas,
} from "@repo/app/agents/lib/session-summary-deltas";
import type { DateRange } from "@repo/app/shared/lib/format-utils";
import {
  type MatchingTotal,
  MatchingTotalPhase,
} from "@repo/app/shared/lib/matching-total";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SESSIONS_METRIC_CARD_LABEL } from "../sessions-summary-card-labels";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const NO_PRIOR_PERIOD = "No prior period";
const DECLINED = "No comparison";
const PENDING_NAME = "Comparison loading";

const DELTA_CHIP = "metric-delta-chip";

const SESSIONS_TOTAL: MatchingTotal = {
  phase: MatchingTotalPhase.Exact,
  total: 12,
};

const BOUNDED_RANGE: DateRange = "30d";

const PRESENT_DELTAS: AgentSessionUsageComparisonDeltas = { sessions: 63 };
const PRESENT_CHIP_TEXT = "+63%";

function usageFixture(
  deltas?: AgentSessionUsageComparisonDeltas
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      apiEstimatedCost: 42,
      comparison:
        deltas === undefined
          ? undefined
          : {
              priorStartDate: "2026-07-01T00:00:00.000Z",
              priorEndDate: "2026-07-30T23:59:59.999Z",
              deltas,
            },
      totalEstimatedCost: 42,
      totalInputTokens: 10,
      totalOutputTokens: 20,
      totalSessions: 12,
    }
  );
}

function cardFor(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!(card instanceof HTMLElement)) {
    throw new Error(`No metric card found for "${label}"`);
  }
  return card;
}

function renderStrip({
  usage,
  dateRange = BOUNDED_RANGE,
}: {
  usage: AgentSessionUsageSummary | undefined;
  dateRange?: DateRange;
}): HTMLElement {
  const deltas = buildSessionSummaryDeltas({
    current: usage,
    dateRange,
    pending: false,
    suppressed: false,
  });
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <SessionsSummaryCards
        deltas={deltas}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usage}
      />
    </AppCoreStoryProviders>
  );
  return cardFor(SESSIONS_METRIC_CARD_LABEL);
}

function renderDeltas(deltas: SessionSummaryDeltas): HTMLElement {
  render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <SessionsSummaryCards
        deltas={deltas}
        isLoading={false}
        matchingTotal={SESSIONS_TOTAL}
        usage={usageFixture(PRESENT_DELTAS)}
      />
    </AppCoreStoryProviders>
  );
  return cardFor(SESSIONS_METRIC_CARD_LABEL);
}

describe("the settled delta slot (ISS-7525)", () => {
  it("grades the movement when the producer emitted one", () => {
    const card = renderStrip({
      usage: usageFixture(PRESENT_DELTAS),
    });

    expect(within(card).getByTestId(DELTA_CHIP)).toHaveTextContent(
      PRESENT_CHIP_TEXT
    );
    expect(within(card).queryByText(DECLINED)).toBeNull();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
  });

  it("says the comparison was declined, not that no prior period existed", () => {
    const card = renderStrip({
      usage: usageFixture({}),
    });

    expect(within(card).getByText(DECLINED)).toBeInTheDocument();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("still says 'No prior period' when the response carried no comparison", () => {
    const card = renderStrip({
      usage: usageFixture(),
    });

    expect(within(card).getByText(NO_PRIOR_PERIOD)).toBeInTheDocument();
    expect(within(card).queryByText(DECLINED)).toBeNull();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });

  it("keeps 'No prior period' on an unbounded range whatever the payload holds", () => {
    const card = renderStrip({
      dateRange: "all",
      usage: usageFixture(PRESENT_DELTAS),
    });

    expect(within(card).getByText(NO_PRIOR_PERIOD)).toBeInTheDocument();
    expect(within(card).queryByText(DECLINED)).toBeNull();
    expect(within(card).queryByTestId(DELTA_CHIP)).toBeNull();
  });
});

describe("pending outranks a measured prior period (ISS-7525)", () => {
  it("shimmers rather than reporting a decline while the read is in flight", () => {
    const card = renderDeltas({
      deliveryCompared: false,
      label: "vs. prior 30 days",
      pending: true,
      priorPeriodMeasured: true,
    });

    expect(within(card).getByText(PENDING_NAME)).toBeInTheDocument();
    expect(within(card).queryByText(DECLINED)).toBeNull();
    expect(within(card).queryByText(NO_PRIOR_PERIOD)).toBeNull();
  });

  it("reports the decline once that same object is no longer pending", () => {
    const card = renderDeltas({
      deliveryCompared: false,
      label: "vs. prior 30 days",
      priorPeriodMeasured: true,
    });

    expect(within(card).getByText(DECLINED)).toBeInTheDocument();
    expect(within(card).queryByText(PENDING_NAME)).toBeNull();
  });
});
