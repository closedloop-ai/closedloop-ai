import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { SessionSortKey } from "@repo/app/agents/lib/session-sort-group";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { expectCriticalAxeClean } from "@repo/app/test/a11y/axe";
import {
  A11yTheme,
  expectElementContrast,
  themeBackground,
} from "@repo/app/test/a11y/contrast";
import { A11yThemeRoot } from "@repo/app/test/a11y/react";
import type { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import { REFRESHING_ONSET_MS } from "../dashboard-refreshing";
import { DashboardRowTour } from "../dashboard-tiles";
import {
  InsightsOverviewDashboard,
  RECENT_SESSIONS_DESCRIPTION,
} from "../insights-overview-dashboard";
import {
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_TITLE,
  WEB_RECENT_SESSIONS_TITLE,
} from "../recent-sessions-copy";
import { withDashboardQueryClient } from "./dashboard-query-client";
import {
  ALL_ROW_DATA,
  expectedRowTours,
  NO_ROW_DATA,
  renderedRowTours,
} from "./dashboard-row-visibility-contract";
import {
  AI_IMPACT_RE,
  DEGRADED_RE,
  emptySeries,
  errored,
  NO_SESSIONS_RE,
  pending,
  refetching,
  refetchingSessions,
  SESSIONS_ERROR_RE,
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
  DashboardRowContent: ({
    row,
    deltaLabel,
    getTileAvailability,
    periodLabel,
  }: {
    row: { tour: string };
    deltaLabel?: string;
    getTileAvailability?: unknown;
    periodLabel?: string;
  }) => (
    <div
      data-delta-label={deltaLabel}
      data-has-availability={typeof getTileAvailability === "function"}
      data-period-label={periodLabel}
      data-testid={`row-${row.tour}`}
    />
  ),
}));

vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));

const PINNED_WINDOW_DAYS = 7;
const SYNCED_WINDOW_RE = /always last 7 days.*synced agent runs/i;
const MS_PER_DAY = 86_400_000;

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

const renderDashboard = (
  enabledFlags: string[] = [],
  theme?: A11yTheme,
  queryClient?: QueryClient
) => {
  const dashboard = withDashboardQueryClient(
    <InsightsDataSourceProvider value={createInsightsDataSource()}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        <InsightsOverviewDashboard
          emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
          getSessionHref={() => "/x"}
        />
      </FeatureFlagAdapterProvider>
    </InsightsDataSourceProvider>,
    queryClient
  );

  if (theme) {
    return render(<A11yThemeRoot theme={theme}>{dashboard}</A11yThemeRoot>);
  }

  return render(dashboard);
};

const renderDashboardForA11y = (theme: A11yTheme) =>
  render(
    withDashboardQueryClient(
      <A11yThemeRoot theme={theme}>
        <InsightsDataSourceProvider value={createInsightsDataSource()}>
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
          >
            <InsightsOverviewDashboard
              emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
              getSessionHref={() => "/x"}
            />
          </FeatureFlagAdapterProvider>
        </InsightsDataSourceProvider>
      </A11yThemeRoot>
    )
  );

const REFRESHING_RE = /refreshing/i;

const lastPeriod = () => hooks.useDeliveryInsights.mock.calls.at(-1)?.[0];
describe("InsightsOverviewDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it.each([A11yTheme.Light, A11yTheme.Dark])(
    "keeps dashboard critical a11y and contrast clean in %s theme",
    async (theme) => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboardForA11y(theme);

      await expectCriticalAxeClean(container);
      expectElementContrast(screen.getByText(WEB_RECENT_SESSIONS_TITLE), {
        background: themeBackground(theme),
        label: `dashboard recent sessions ${theme}`,
      });
    }
  );

  it("does not flash the empty state while the sessions query is still loading", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(pending());

    renderDashboard();

    expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
  });

  it("loads Recent Sessions with the Sessions page default activity window", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(hooks.useAgentSessions).toHaveBeenCalledWith(
      {
        limit: 8,
        startDate: expect.any(String),
        sortBy: SessionSortKey.LastActivity,
        sortDir: "desc",
        viewerScope: AgentSessionViewerScope.Self,
      },
      { enabled: true }
    );
  });

  it("shows the empty state only once analytics and sessions resolve with no sessions", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(0));

    renderDashboard();

    expect(screen.getByText(NO_SESSIONS_RE)).toBeInTheDocument();
  });

  it("surfaces the recent-sessions error fallback inside the ready state when the session feed errors", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(errored());

    renderDashboard();

    expect(screen.getByText(SESSIONS_ERROR_RE)).toBeInTheDocument();
    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
    expect(
      screen.queryByTestId("synced-sessions-table")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
  });

  it("omits the desktop-only heatmap and autonomy rows when the API does not serve them", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
    expect(screen.getByTestId("row-models")).toBeInTheDocument();
    expect(screen.getByTestId("row-prs")).toBeInTheDocument();
    expect(screen.getByTestId("row-distribution")).toBeInTheDocument();
    expect(screen.queryByTestId("row-activity")).not.toBeInTheDocument();
    expect(screen.queryByTestId("row-autonomy")).not.toBeInTheDocument();
    expect(screen.getByText(WEB_RECENT_SESSIONS_TITLE)).toBeInTheDocument();
  });

  it("passes tile availability wiring to overview rows", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(screen.getByTestId("row-stats")).toHaveAttribute(
      "data-has-availability",
      "true"
    );
  });

  it("renders the heatmap and autonomy rows when their data is present", () => {
    setInsights({
      utilization: succeeded({
        kpis: [],
        charts: {
          eventActivity: emptySeries,
          activityHeatmap: { days: [], cells: [] },
        },
      }),
      agents: succeeded({
        kpis: [],
        charts: {
          modelUsageOverTime: emptySeries,
          modelBreakdown: [],
          autonomyTrend: emptySeries,
        },
      }),
    });
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(screen.getByTestId("row-activity")).toBeInTheDocument();
    expect(screen.getByTestId("row-autonomy")).toBeInTheDocument();
  });

  it.each([
    ["none", NO_ROW_DATA],
    ["all", ALL_ROW_DATA],
  ])(
    "renders exactly the rows the shared rule keeps when %s of the row data is present",
    (_label, payloads) => {
      setInsights({
        delivery: succeeded(payloads.delivery),
        utilization: succeeded(payloads.utilization),
        agents: succeeded(payloads.agents),
      });
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      renderDashboard();

      expect(renderedRowTours(document)).toEqual(expectedRowTours(payloads));
    }
  );

  it("uses row-data fixtures the shared rule tells apart", () => {
    expect(expectedRowTours(NO_ROW_DATA)).toEqual([
      DashboardRowTour.Stats,
      DashboardRowTour.Models,
      DashboardRowTour.Prs,
      DashboardRowTour.Distribution,
    ]);
    expect(expectedRowTours(ALL_ROW_DATA)).toEqual([
      DashboardRowTour.Stats,
      DashboardRowTour.Activity,
      DashboardRowTour.Models,
      DashboardRowTour.Autonomy,
      DashboardRowTour.Frustration,
      DashboardRowTour.Prs,
      DashboardRowTour.Distribution,
    ]);
  });

  it("renders the AI Impact card after the headline row for everyone (FEA-4000 graduated)", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(screen.getByTestId("row-stats")).toBeInTheDocument();
    expect(screen.getByText(AI_IMPACT_RE)).toBeInTheDocument();
  });

  it("defaults to the 7d window and labels KPI deltas WoW", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();

    expect(lastPeriod()).toBe("7");
    expect(screen.getByTestId("row-stats")).toHaveAttribute(
      "data-delta-label",
      "WoW"
    );
    expect(screen.getByLabelText("Last 90 days")).toBeInTheDocument();
  });

  it("re-drives the insights period and delta label when the picker changes", () => {
    setInsights({});
    hooks.useAgentSessions.mockReturnValue(sessions(3));

    renderDashboard();
    expect(lastPeriod()).toBe("7");

    fireEvent.click(screen.getByLabelText("Last 90 days"));

    expect(lastPeriod()).toBe("90");
    expect(screen.getByTestId("row-stats")).toHaveAttribute(
      "data-delta-label",
      "QoQ"
    );
  });

  describe("Recent Sessions pinned window", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-05-20T12:00:00.000Z"));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("discloses the Recent Sessions window and keeps it pinned when the picker moves", () => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      renderDashboard();
      expect(lastPeriod()).toBe("7");
      expect(screen.getByText(WEB_RECENT_SESSIONS_TITLE)).toBeVisible();
      expect(screen.queryByText(DESKTOP_RECENT_SESSIONS_TITLE)).toBeNull();
      expect(screen.queryByText(DESKTOP_SYNCED_SESSIONS_TITLE)).toBeNull();
      expect(screen.getByText(RECENT_SESSIONS_DESCRIPTION)).toHaveTextContent(
        SYNCED_WINDOW_RE
      );

      fireEvent.click(screen.getByLabelText("Last 90 days"));

      expect(lastPeriod()).toBe("90");
      expect(screen.getByText(RECENT_SESSIONS_DESCRIPTION)).toBeInTheDocument();
      const startDates = new Set(
        hooks.useAgentSessions.mock.calls
          .filter((call) => call[0]?.countOnly !== true)
          .map((call) => call[0]?.startDate)
      );
      expect(startDates.size).toBe(1);
      const [queriedStart] = [...startDates];
      expect(Date.now() - Date.parse(queriedStart as string)).toBe(
        PINNED_WINDOW_DAYS * MS_PER_DAY
      );
    });
  });

  describe("per-section loading treatment", () => {
    const skeletons = (container: HTMLElement) =>
      container.querySelectorAll('[data-slot="skeleton"]');

    it("paints the shell with skeleton rows (not a blank page) while every section loads", () => {
      setInsights({
        delivery: pending(),
        utilization: pending(),
        agents: pending(),
      });
      hooks.useAgentSessions.mockReturnValue(pending());

      const { container } = renderDashboard();

      expect(screen.getByLabelText("Last 7 days")).toBeInTheDocument();
      expect(skeletons(container).length).toBeGreaterThan(0);
      expect(screen.queryByTestId("row-stats")).not.toBeInTheDocument();
      expect(screen.queryByTestId("row-models")).not.toBeInTheDocument();
      expect(screen.queryByTestId("row-prs")).not.toBeInTheDocument();
      expect(screen.queryByText(NO_SESSIONS_RE)).not.toBeInTheDocument();
      expect(screen.queryByText(DEGRADED_RE)).not.toBeInTheDocument();
    });

    it("resolves each section independently: a slow section skeletons only its own rows", () => {
      setInsights({
        delivery: succeeded(webDelivery),
        utilization: succeeded(webUtilization),
        agents: pending(),
      });
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboard();

      expect(screen.getByTestId("row-stats")).toBeInTheDocument();
      expect(screen.getByTestId("row-prs")).toBeInTheDocument();
      expect(screen.queryByTestId("row-models")).not.toBeInTheDocument();
      expect(screen.queryByTestId("row-distribution")).not.toBeInTheDocument();
      expect(skeletons(container).length).toBeGreaterThan(0);
    });

    it("swaps every skeleton for content once all sections resolve", () => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboard();

      expect(screen.getByTestId("row-stats")).toBeInTheDocument();
      expect(screen.getByTestId("row-models")).toBeInTheDocument();
      expect(screen.getByTestId("row-prs")).toBeInTheDocument();
      expect(screen.getByTestId("row-distribution")).toBeInTheDocument();
      expect(skeletons(container).length).toBe(0);
    });
  });

  describe("single header refreshing indicator", () => {
    const skeletons = (container: HTMLElement) =>
      container.querySelectorAll('[data-slot="skeleton"]');

    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    });

    const triggerUserRefresh = () => {
      setInsights({
        delivery: refetching(webDelivery),
        utilization: refetching(webUtilization),
        agents: refetching(webAgents),
      });
      hooks.useAgentSessions.mockReturnValue(refetchingSessions(3));
      act(() => {
        fireEvent.click(screen.getByLabelText("Last 90 days"));
      });
      act(() => {
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });
    };

    it("shows one header 'Refreshing' indicator (never a skeleton, never dimmed content) on a user-driven range refresh", () => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboard();
      expect(screen.queryByText(REFRESHING_RE)).not.toBeInTheDocument();
      expect(screen.getByTestId("row-stats")).toBeInTheDocument();

      triggerUserRefresh();

      expect(screen.getAllByText(REFRESHING_RE)).toHaveLength(1);
      expect(screen.getByTestId("row-stats")).toBeInTheDocument();
      expect(skeletons(container).length).toBe(0);
      expect(container.querySelectorAll('[aria-busy="true"]').length).toBe(0);
    });

    it("does not flash the indicator for a background refetch at the SAME range/scope (poll / invalidation)", () => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const queryClient = createTestQueryClient();
      const { rerender } = renderDashboard([], undefined, queryClient);

      setInsights({
        delivery: refetching(webDelivery),
        utilization: refetching(webUtilization),
        agents: refetching(webAgents),
      });
      hooks.useAgentSessions.mockReturnValue(refetchingSessions(3));
      act(() => {
        rerender(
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
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });

      expect(screen.queryByText(REFRESHING_RE)).not.toBeInTheDocument();
    });

    it("shows no indicator and no skeleton flicker once every section has settled", () => {
      setInsights({});
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboard();
      act(() => {
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });

      expect(screen.queryByText(REFRESHING_RE)).not.toBeInTheDocument();
      expect(skeletons(container).length).toBe(0);
    });

    it("keeps the first-load skeleton (never the refreshing indicator) while a section is on its first load", () => {
      setInsights({
        delivery: succeeded(webDelivery),
        utilization: succeeded(webUtilization),
        agents: pending(),
      });
      hooks.useAgentSessions.mockReturnValue(sessions(3));

      const { container } = renderDashboard();
      act(() => {
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });

      expect(screen.queryByTestId("row-models")).not.toBeInTheDocument();
      expect(skeletons(container).length).toBeGreaterThan(0);
      expect(screen.queryByText(REFRESHING_RE)).not.toBeInTheDocument();
    });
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
