import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { insightsKeys } from "@repo/app/insights/hooks/use-insights";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import { DASHBOARD_ROW_LABELS, DashboardRowTour } from "../dashboard-tiles";
import { DashboardTourAnchor } from "../dashboard-tour-anchors";
import { InsightsOverviewDashboard } from "../insights-overview-dashboard";
import { withDashboardQueryClient } from "./dashboard-query-client";
import {
  AI_IMPACT_RE,
  AUTONOMY_DEGRADED_RE,
  DEGRADED_RE,
  errored,
  NO_SESSIONS_RE,
  pending,
  RETRY_BUSY_RE,
  RETRY_IDLE_RE,
  RETRY_RE,
  RETRYING_RE,
  ROW_DEGRADED_RE,
  retryNameFor,
  sessions,
  succeeded,
  webAgents,
  webDelivery,
  webUtilization,
} from "./dashboard-suite-fixtures";

const hooks = vi.hoisted(() => ({
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  useAgentSessions: vi.fn(),
}));

vi.mock("@repo/app/insights/hooks/use-insights", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/app/insights/hooks/use-insights")
  >()),
  useDeliveryInsights: hooks.useDeliveryInsights,
  useUtilizationInsights: hooks.useUtilizationInsights,
  useAgentsInsights: hooks.useAgentsInsights,
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessions: hooks.useAgentSessions,
}));

vi.mock("../dashboard-rows", () => ({
  DashboardRowContent: ({ row }: { row: { tour: string } }) => (
    <div data-testid={`row-${row.tour}`} />
  ),
}));

vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));

function setInsights(state: {
  delivery?: ReturnType<typeof succeeded>;
  utilization?: ReturnType<typeof succeeded>;
  agents?: ReturnType<typeof succeeded>;
}) {
  hooks.useDeliveryInsights.mockReturnValue(
    state.delivery ?? succeeded(webDelivery)
  );
  hooks.useUtilizationInsights.mockReturnValue(
    state.utilization ?? succeeded(webUtilization)
  );
  hooks.useAgentsInsights.mockReturnValue(state.agents ?? succeeded(webAgents));
}

const renderDashboard = (queryClient?: QueryClient) =>
  render(
    withDashboardQueryClient(
      <InsightsDataSourceProvider value={createInsightsDataSource()}>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <InsightsOverviewDashboard
            emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
            getSessionHref={() => "/x"}
          />
        </FeatureFlagAdapterProvider>
      </InsightsDataSourceProvider>,
      queryClient
    )
  );

const sectionKey = (section: InsightsSection) =>
  insightsKeys.section(
    section,
    hooks.useDeliveryInsights.mock.calls.at(-1)?.[0],
    hooks.useDeliveryInsights.mock.calls.at(-1)?.[1],
    hooks.useDeliveryInsights.mock.calls.at(-1)?.[2]
  );
const agentsSectionKey = () => sectionKey(InsightsSection.Agents);

const impactSlot = (container: HTMLElement) =>
  container.querySelector(`[data-tour="${DashboardTourAnchor.Stats}"]`)
    ?.nextElementSibling ?? null;

describe("InsightsOverviewDashboard section degradation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("keeps every other section rendered when one insights section errors", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
    expect(screen.getByTestId("row-prs")).toBeInTheDocument();
    expect(screen.queryByTestId("row-models")).not.toBeInTheDocument();
    expect(screen.getAllByText(ROW_DEGRADED_RE).length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: RETRY_RE }).length
    ).toBeGreaterThan(0);
  });

  it("replaces the whole body only once every insights section has failed", () => {
    setInsights({
      agents: errored(),
      delivery: errored(),
      utilization: errored(),
    });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.getByText(DEGRADED_RE)).toBeInTheDocument();
    expect(screen.queryByTestId("row-stats")).not.toBeInTheDocument();
    expect(screen.queryByTestId("row-prs")).not.toBeInTheDocument();
  });

  it("keeps the rows standing when TWO of the three sections fail", () => {
    setInsights({ delivery: errored(), utilization: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.queryByText(DEGRADED_RE)).not.toBeInTheDocument();
    expect(screen.getByTestId("row-models")).toBeInTheDocument();
  });

  it("withholds the tour anchor from a degraded row, and keeps it on a healthy one", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(
      document.querySelector(`[data-tour="${DashboardTourAnchor.Prs}"]`)
    ).not.toBeNull();
    expect(
      document.querySelector(`[data-tour="${DashboardTourAnchor.Models}"]`)
    ).toBeNull();
  });

  it("keeps the stats anchor on an Agents failure and withholds it on a Utilization one", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));
    const agentsFailed = renderDashboard();

    expect(
      agentsFailed.container.querySelector(
        `[data-tour="${DashboardTourAnchor.Stats}"]`
      )
    ).not.toBeNull();
    agentsFailed.unmount();

    vi.clearAllMocks();
    setInsights({ utilization: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));
    const utilizationFailed = renderDashboard();

    expect(
      utilizationFailed.container.querySelector(
        `[data-tour="${DashboardTourAnchor.Stats}"]`
      )
    ).toBeNull();
  });

  it("drops a data-conditional row whose section failed rather than claiming it broke", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.queryByText(AUTONOMY_DEGRADED_RE)).not.toBeInTheDocument();
    expect(screen.getAllByText(ROW_DEGRADED_RE).length).toBeGreaterThan(0);
  });

  it("keeps the AI Impact card when a section it never reads fails", () => {
    setInsights({ utilization: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.getByText(AI_IMPACT_RE)).toBeInTheDocument();
  });

  it("keeps the AI Impact card when a section it DOES read fails", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    expect(screen.getByText(AI_IMPACT_RE)).toBeInTheDocument();
  });

  it("withholds the tour anchor over a card the failure emptied tiles of", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    const { container } = renderDashboard();

    expect(impactSlot(container)).toBeInTheDocument();
    expect(
      container.querySelector(`[data-tour="${DashboardTourAnchor.Impact}"]`)
    ).toBeNull();
  });

  it("draws the AI Impact placeholder while a section it reads is in flight", () => {
    setInsights({ agents: pending() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    const { container } = renderDashboard();

    expect(
      screen.getByText(AI_IMPACT_RE).closest('[aria-hidden="true"]')
    ).not.toBeNull();
    expect(
      impactSlot(container)?.querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
  });

  it("reports the retry in flight on the control that started it", () => {
    setInsights({ agents: { ...errored(), isFetching: true } });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    const retry = screen.getAllByRole("button", { name: RETRYING_RE })[0];
    expect(retry).toBeInTheDocument();
    expect(retry).toBeDisabled();
  });

  it("does not claim an empty dashboard while one section is still in flight", () => {
    setInsights({ agents: pending() });
    hooks.useAgentSessions.mockReturnValue(sessions(0));

    renderDashboard();

    expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
  });

  it("does not call a partially failed dashboard empty on a settled zero count", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(0));

    renderDashboard();

    expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
    expect(screen.getByTestId("row-prs")).toBeInTheDocument();
    expect(screen.getAllByText(ROW_DEGRADED_RE).length).toBeGreaterThan(0);
  });

  it("recovers the failed section from its own row, without a page reload", () => {
    const queryClient = createTestQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard(queryClient);
    fireEvent.click(screen.getAllByRole("button", { name: RETRY_RE })[0]);

    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: agentsSectionKey(),
    });
  });

  it("leaves the healthy sections alone when one row is retried", () => {
    const queryClient = createTestQueryClient();
    const invalidateQueries = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockResolvedValue(undefined);
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard(queryClient);
    fireEvent.click(screen.getAllByRole("button", { name: RETRY_RE })[0]);

    const invalidated = invalidateQueries.mock.calls.map(
      (call) => call[0]?.queryKey
    );
    expect(invalidated).not.toContainEqual(insightsKeys.all);
    expect(invalidated).not.toContainEqual(
      sectionKey(InsightsSection.Delivery)
    );
    expect(invalidated).not.toContainEqual(
      sectionKey(InsightsSection.Utilization)
    );
  });

  it("gives every degraded row's Retry an accessible name of its own", () => {
    setInsights({ agents: errored() });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    const names = screen
      .getAllByRole("button", { name: RETRY_IDLE_RE })
      .map((button) => button.getAttribute("aria-label"));
    expect(names.length).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain(
      retryNameFor(DASHBOARD_ROW_LABELS[DashboardRowTour.Models])
    );
  });

  it("reports only the retried row as retrying, not every degraded row", () => {
    setInsights({
      agents: { ...errored(), isFetching: true },
      delivery: errored(),
    });
    hooks.useAgentSessions.mockReturnValue(sessions(5));

    renderDashboard();

    const idle = screen.getAllByRole("button", { name: RETRY_IDLE_RE });
    const busy = screen.getAllByRole("button", { name: RETRY_BUSY_RE });
    expect(busy.length).toBeGreaterThan(0);
    expect(idle.length).toBeGreaterThan(0);
    for (const button of idle) {
      expect(button).toBeEnabled();
    }
  });
});

function createInsightsDataSource(): InsightsDataSource {
  return {
    availableScopes: [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getTileAvailability: () => ({ state: BranchKpiState.Available }),
    getDelivery: () => Promise.reject(new Error("mocked by hook")),
    getUtilization: () => Promise.reject(new Error("mocked by hook")),
    getAgents: () => Promise.reject(new Error("mocked by hook")),
  };
}
