import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { InsightsSection, KpiFormat } from "@repo/api/src/types/insights";
import {
  TOTAL_ESTIMATED_COST_ALIAS_LABEL,
  TOTAL_ESTIMATED_COST_COPY,
} from "@repo/api/src/types/total-estimated-cost-copy";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import {
  makeDeliveryResponse,
  makeTimeSeries,
} from "@repo/app/insights/components/insights-section-fixtures";
import { DashboardRowContent } from "@repo/app/insights/components/overview/dashboard-rows";
import {
  DASHBOARD_ROWS,
  DashboardRowTour,
} from "@repo/app/insights/components/overview/dashboard-tiles";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const IF_BILLED_TO_API_PATTERN = /\+\$\d[\d,]* if billed to API/;
const DOLLAR_FIGURE_PATTERN = /\$[\d,.]+/;

function splitUsageFixture(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      totalSessions: 12,
      totalEstimatedCost: 18_855,
      subscriptionEstimatedCost: 2030,
      apiEstimatedCost: 16_825,
      meteredEstimatedCost: 42,
      unknownEstimatedCost: 16_783,
      ...overrides,
    }
  );
}

function unsplittableUsageFixture(): AgentSessionUsageSummary {
  return splitUsageFixture({ subscriptionEstimatedCost: -1 });
}

function withNoFlagsSeeded(children: ReactNode) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function renderSessionsStrip(usage: AgentSessionUsageSummary) {
  return render(<SessionsSummaryCards isLoading={false} usage={usage} />);
}

function renderDashboardStatsRow(costValue: number) {
  const statsRow = DASHBOARD_ROWS.find(
    (row) => row.tour === DashboardRowTour.Stats
  );
  if (!statsRow) {
    throw new Error("stats row fixture is missing");
  }
  const delivery = makeDeliveryResponse(makeTimeSeries([]));
  return render(
    withNoFlagsSeeded(
      <DashboardRowContent
        autonomySeries={undefined}
        githubConnect={{
          action: GitHubConnectAction.Connect,
          onConnect: vi.fn(),
        }}
        heatmap={undefined}
        modelSeries={undefined}
        row={statsRow}
        sections={{
          [InsightsSection.Delivery]: {
            ...delivery,
            kpis: [
              ...delivery.kpis,
              {
                key: InsightsKpiKey.Cost,
                label: "Cost",
                value: costValue,
                format: KpiFormat.Currency,
                sub: "subscription-inclusive",
                deltaPct: null,
              },
            ],
          },
        }}
      />
    )
  );
}

function headlineFigure(label: string): string {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!card) {
    throw new Error(`card for ${label} is missing`);
  }
  const match = card.textContent?.match(DOLLAR_FIGURE_PATTERN);
  if (!match) {
    throw new Error(`card for ${label} renders no dollar figure`);
  }
  return match[0];
}

describe("the Sessions Cost card, with no flag seeded (ISS-10636 AC-5)", () => {
  it("headlines the subscription-inclusive total under the card's alias when the partition reconciles", () => {
    renderSessionsStrip(splitUsageFixture());

    expect(
      screen.getByText(TOTAL_ESTIMATED_COST_ALIAS_LABEL)
    ).toBeInTheDocument();
    expect(screen.queryByText(TOTAL_ESTIMATED_COST_COPY.label)).toBeNull();
    expect(headlineFigure(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBe("$18,855");
  });

  it("keeps the total and the label when the producer cannot split", () => {
    renderSessionsStrip(unsplittableUsageFixture());

    expect(headlineFigure(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).toBe("$18,855");
    expect(headlineFigure(TOTAL_ESTIMATED_COST_ALIAS_LABEL)).not.toBe(
      "$16,825"
    );
    expect(screen.queryByText(IF_BILLED_TO_API_PATTERN)).toBeNull();
  });

  it("explains the figure from the one canonical map", async () => {
    const user = userEvent.setup();
    renderSessionsStrip(splitUsageFixture());

    await user.click(
      screen.getByRole("button", {
        name: `About ${TOTAL_ESTIMATED_COST_ALIAS_LABEL}`,
      })
    );
    const dialog = await screen.findByRole("dialog", {
      name: `About ${TOTAL_ESTIMATED_COST_ALIAS_LABEL}`,
    });
    expect(dialog).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);
    expect(dialog).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.how);
  });
});

describe("Dashboard and Sessions on one fixture, with no flag seeded", () => {
  it("render the same dollar figure and tooltip, each under its own label", async () => {
    const user = userEvent.setup();
    const usage = splitUsageFixture();
    const sessions = renderSessionsStrip(usage);
    const sessionsFigure = headlineFigure(TOTAL_ESTIMATED_COST_ALIAS_LABEL);
    sessions.unmount();

    renderDashboardStatsRow(usage.totalEstimatedCost);
    expect(headlineFigure(TOTAL_ESTIMATED_COST_COPY.label)).toBe(
      sessionsFigure
    );
    expect(screen.queryByText("Cost")).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
      })
    );
    const dialog = await screen.findByRole("dialog", {
      name: `About ${TOTAL_ESTIMATED_COST_COPY.label}`,
    });
    expect(dialog).toHaveTextContent(TOTAL_ESTIMATED_COST_COPY.info.what);
    expect(dialog).not.toHaveTextContent("subscription-inclusive");
  });
});
