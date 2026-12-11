import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { FirstLaunchDashboard } from "../first-launch-dashboard";

const STUB_DASHBOARD_ROWS = vi.hoisted(() => [
  { tour: "stats" },
  { tour: "activity" },
  { tour: "models" },
  { tour: "prs" },
  { tour: "distribution" },
]);

const REAL_DASHBOARD_ROW_TOUR = vi.hoisted(() => ({
  Stats: "stats",
  Activity: "activity",
  Models: "models",
  Autonomy: "autonomy",
  Frustration: "frustration",
  Prs: "prs",
  Distribution: "distribution",
}));

const hooks = vi.hoisted(() => ({
  DashboardRowContent: vi.fn(),
  Tour: vi.fn(),
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
}));

const authStatus = vi.hoisted(() => ({ value: "" as string }));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: {
      status: authStatus.value,
      userId: null,
      organizationId: null,
    },
    beginSignIn: vi.fn(),
    cancelSignIn: vi.fn(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessions: hooks.useAgentSessions,
}));
vi.mock("../dashboard-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../dashboard-state")>()),
  useDashboardSessionSource: () => ({
    ready: true,
    importInProgress: false,
    unavailable: false,
  }),
  useSessionsCountFresh: () => true,
}));
vi.mock("@repo/app/insights/hooks/use-insights", () => ({
  insightsKeys: { all: ["insights"] },
  useDeliveryInsights: hooks.useDeliveryInsights,
  useUtilizationInsights: hooks.useUtilizationInsights,
  useAgentsInsights: hooks.useAgentsInsights,
}));
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: "30d",
    setDateRange: vi.fn(),
    period: "30d",
    periodLabel: "Last 30 days",
    deltaLabel: "vs. prior 30 days",
  }),
}));
vi.mock("@repo/app/insights/components/overview/ai-impact-slot", () => ({
  AiImpactSlot: () => null,
}));
vi.mock("@repo/app/insights/components/overview/dashboard-tiles", () => ({
  DASHBOARD_ROWS: STUB_DASHBOARD_ROWS,
  DashboardRowTour: REAL_DASHBOARD_ROW_TOUR,
}));
vi.mock("@repo/app/insights/lib/tile-availability", () => ({
  resolveMissingSourceTileAvailability: vi.fn(),
}));
vi.mock("@repo/app/shared/feature-flags/feature-flagged", () => ({
  FeatureFlagged: () => null,
}));
vi.mock("@repo/app/insights/components/overview/dashboard-rows", () => ({
  DashboardRowContent: (props: { row: { tour: string } }) => {
    hooks.DashboardRowContent(props);
    return <div data-testid="dashboard-row" />;
  },
}));
vi.mock("@repo/app/shared/components/date-range-filter", () => ({
  DateRangeFilter: () => null,
}));
vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));
vi.mock("../dashboard-loading", () => ({
  DashboardLoading: () => <div data-testid="dashboard-loading" />,
}));
vi.mock(
  "@repo/app/onboarding/components/dashboard-tour/dashboard-tour",
  () => ({
    Tour: (props: { active: boolean }) => {
      hooks.Tour(props);
      return null;
    },
  })
);
vi.mock("../layout/page-shell", () => ({
  PageShell: ({
    actions,
    children,
  }: {
    actions: ReactNode;
    children: ReactNode;
  }) => (
    <div>
      {actions}
      {children}
    </div>
  ),
  DashboardCard: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

function sessionsResult(
  overrides: Partial<{
    data: { total: number; items: unknown[] } | undefined;
    isLoading: boolean;
    isSuccess: boolean;
    isError: boolean;
    dataUpdatedAt: number;
  }> = {}
) {
  return {
    data: { total: 0, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    dataUpdatedAt: 1,
    ...overrides,
  };
}

function insightResult(
  overrides: Partial<{
    isSuccess: boolean;
    isLoading: boolean;
    isError: boolean;
    isFetching: boolean;
    data: unknown;
  }> = {}
) {
  return {
    isSuccess: false,
    isLoading: false,
    isError: false,
    isFetching: false,
    data: undefined,
    ...overrides,
  };
}

function allInsightsLoaded() {
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: {} })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: { charts: {} } })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({
      isSuccess: true,
      data: { kpis: [], charts: { modelBreakdown: [] } },
    })
  );
}

function renderDashboard(sourceOverrides: Partial<InsightsDataSource> = {}) {
  const source: InsightsDataSource = {
    availableScopes: [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getAgents: vi.fn(),
    getDelivery: vi.fn(),
    getUtilization: vi.fn(),
    ...sourceOverrides,
  };
  return render(<FirstLaunchDashboard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsDataSourceProvider value={source}>
          {children}
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    ),
  });
}

beforeEach(() => {
  authStatus.value = DesktopAuthStatus.SignedOut;
});

describe("DashboardEmptySurface gating formula (FEA-2650)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.useAgentSessions.mockReturnValue(sessionsResult());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows empty when analytics loaded + zero sessions + no active import", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.getByText("No agent sessions yet")).toBeDefined();
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
  });

  it("shows loading skeleton — NOT the empty state — while analytics are still loading with zero sessions", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isLoading: true })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({ isSuccess: true, data: { charts: {} } })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
    expect(screen.queryByText("No agent sessions yet")).toBeNull();
  });

  it("renders dashboard rows — neither loading nor empty — when analytics loaded with sessions", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 3, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByText("No agent sessions yet")).toBeNull();
    expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
  });
});

const queryClientMocks = vi.hoisted(() => ({
  invalidateQueries: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query"
  );
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: queryClientMocks.invalidateQueries,
    }),
  };
});

vi.mock("@repo/app/onboarding/hooks/use-guided-onboarding", async () => {
  const { guidedOnboardingStubModule } = await import(
    "./guided-onboarding-stub"
  );
  return guidedOnboardingStubModule();
});
const RETRY_NAME_PATTERN = /retry/i;

describe("Errored insights section — error state and retry (FEA-3240)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.useAgentSessions.mockReturnValue(sessionsResult());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows error state with Retry button when one insights section errors", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: true, isFetching: false })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: {} },
        isFetching: false,
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
        isFetching: false,
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(
      screen.getByText("Dashboard metrics are temporarily unavailable.")
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: RETRY_NAME_PATTERN })
    ).toBeDefined();
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
  });

  it("shows loading treatment after Retry is clicked", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: true, isFetching: false })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: {} },
        isFetching: false,
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
        isFetching: false,
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    const { rerender } = renderDashboard();

    const retryBtn = screen.getByRole("button", { name: RETRY_NAME_PATTERN });
    act(() => {
      retryBtn.click();
    });

    expect(queryClientMocks.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["insights"],
    });

    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: false, isFetching: true })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: false, isFetching: true })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: false, isFetching: true })
    );

    act(() => {
      rerender(<FirstLaunchDashboard />);
    });

    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
    expect(
      screen.queryByText("Dashboard metrics are temporarily unavailable.")
    ).toBeNull();
  });

  it("restores dashboard when retry succeeds", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: true, isFetching: false })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: {} },
        isFetching: false,
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
        isFetching: false,
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    const { rerender } = renderDashboard();

    act(() => {
      screen.getByRole("button", { name: RETRY_NAME_PATTERN }).click();
    });

    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: true, data: {}, isFetching: false })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: {} },
        isFetching: false,
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
        isFetching: false,
      })
    );

    act(() => {
      rerender(
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <InsightsDataSourceProvider
            value={{
              availableScopes: [InsightsScope.Me],
              availableSections: [
                InsightsSection.Delivery,
                InsightsSection.Utilization,
                InsightsSection.Agents,
              ],
              getAgents: vi.fn(),
              getDelivery: vi.fn(),
              getUtilization: vi.fn(),
            }}
          >
            <FirstLaunchDashboard />
          </InsightsDataSourceProvider>
        </FeatureFlagAdapterProvider>
      );
    });

    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(
      screen.queryByText("Dashboard metrics are temporarily unavailable.")
    ).toBeNull();
    expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
  });

  it("masks error state during retry when query is still isError + isFetching", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false, isError: true, isFetching: true })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: {} },
        isFetching: true,
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { kpis: [], charts: { modelBreakdown: [] } },
        isFetching: true,
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(
      screen.getByText("Dashboard metrics are temporarily unavailable.")
    ).toBeDefined();

    act(() => {
      screen.getByRole("button", { name: RETRY_NAME_PATTERN }).click();
    });

    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
    expect(
      screen.queryByText("Dashboard metrics are temporarily unavailable.")
    ).toBeNull();
  });
});
