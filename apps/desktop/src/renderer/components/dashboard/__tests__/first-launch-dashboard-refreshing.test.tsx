import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { REFRESHING_ONSET_MS } from "@repo/app/insights/components/overview/dashboard-refreshing";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import type { InsightsTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import type { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { FirstLaunchDashboard } from "../first-launch-dashboard";

const REFRESHING_RE = /refreshing/i;

type DashboardRowContentPropsForTest = {
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  modelSeries?: unknown;
  modelTokenSeries?: unknown;
  frustrationSeries?: unknown;
  row: { tour: string };
  stale?: boolean;
};

const hooks = vi.hoisted(() => ({
  DashboardRowContent:
    vi.fn<(props: DashboardRowContentPropsForTest) => void>(),
  Tour: vi.fn<(props: TourProps) => void>(),
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  sessionSource: {
    value: { ready: true, importInProgress: false, unavailable: false },
  },
}));

const authState = vi.hoisted(() => ({ status: "" as string }));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: authState.status, userId: null, organizationId: null },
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
  useDashboardSessionSource: () => hooks.sessionSource.value,
}));
vi.mock("@repo/app/insights/hooks/use-insights", () => ({
  insightsKeys: { all: ["insights"] },
  useDeliveryInsights: hooks.useDeliveryInsights,
  useUtilizationInsights: hooks.useUtilizationInsights,
  useAgentsInsights: hooks.useAgentsInsights,
}));
vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query"
  );
  return {
    ...actual,
    useQueryClient: () => ({
      invalidateQueries: vi.fn().mockResolvedValue(undefined),
    }),
  };
});
const dashboardRange = { period: "30d" };
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: "30d",
    setDateRange: vi.fn(),
    period: dashboardRange.period,
    periodLabel: "Last 30 days",
    deltaLabel: "vs. prior 30 days",
  }),
}));

vi.mock("@repo/app/insights/components/overview/dashboard-rows", () => ({
  DashboardRowContent: (props: DashboardRowContentPropsForTest) => {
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
    Tour: (props: TourProps) => {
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

vi.mock("@repo/app/onboarding/hooks/use-guided-onboarding", async () => {
  const { guidedOnboardingStubModule } = await import(
    "./guided-onboarding-stub"
  );
  return guidedOnboardingStubModule();
});
type SessionsFixture = {
  data: { total: number; items: unknown[] } | undefined;
  isLoading: boolean;
  isSuccess: boolean;
  isError: boolean;
  isFetching: boolean;
  dataUpdatedAt: number;
};

let currentSessionsFixture: SessionsFixture;

function sessionsResult(overrides: Partial<SessionsFixture> = {}) {
  currentSessionsFixture = {
    data: { total: 0, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    isFetching: false,
    dataUpdatedAt: 1,
    ...overrides,
  };
  return currentSessionsFixture;
}

function insightResult(
  overrides: Partial<{
    isSuccess: boolean;
    isError: boolean;
    isFetching: boolean;
    isPlaceholderData: boolean;
    data: unknown;
  }> = {}
) {
  return {
    isSuccess: false,
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    data: undefined,
    ...overrides,
  };
}

const LOCAL_HEATMAP = { days: [], cells: [] };
const LOCAL_AUTONOMY_TREND = { series: [], points: [] };

function allInsightsLoaded() {
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: { kpis: [], charts: {} } })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({
      isSuccess: true,
      data: { kpis: [], charts: { activityHeatmap: LOCAL_HEATMAP } },
    })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({
      isSuccess: true,
      data: {
        kpis: [],
        charts: {
          modelBreakdown: [],
          autonomyTrend: LOCAL_AUTONOMY_TREND,
        },
      },
    })
  );
}

function landFreshSessionsPoll(rerender: (ui: ReactElement) => void) {
  currentSessionsFixture = {
    ...currentSessionsFixture,
    dataUpdatedAt: currentSessionsFixture.dataUpdatedAt + 1,
  };
  hooks.useAgentSessions.mockReturnValue(currentSessionsFixture);
  act(() => {
    rerender(<FirstLaunchDashboard />);
  });
}

function renderDashboard(
  sourceOverrides: Partial<InsightsDataSource> = {},
  enabledFlags: string[] = []
) {
  const source = createInsightsSource(sourceOverrides);
  const result = render(<FirstLaunchDashboard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
      >
        <InsightsDataSourceProvider value={source}>
          {children}
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    ),
  });
  landFreshSessionsPoll(result.rerender);
  return { ...result, source };
}

beforeEach(() => {
  authState.status = DesktopAuthStatus.SignedOut;
});

describe("FirstLaunchDashboard refresh disclosure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dashboardRange.period = "30d";
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.useAgentSessions.mockReturnValue(sessionsResult());
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: false,
      unavailable: false,
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a single header 'Refreshing' indicator (no dimmed rows) on a user-driven range refresh", () => {
    vi.useFakeTimers();
    try {
      allInsightsLoaded();
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 5, items: [] } })
      );
      const { container, rerender } = renderDashboard();
      expect(screen.queryByText(REFRESHING_RE)).toBeNull();

      dashboardRange.period = "7d";
      hooks.useDeliveryInsights.mockReturnValue(
        insightResult({ isSuccess: true, isFetching: true, data: {} })
      );
      hooks.useUtilizationInsights.mockReturnValue(
        insightResult({
          isSuccess: true,
          isFetching: true,
          data: { charts: {} },
        })
      );
      hooks.useAgentsInsights.mockReturnValue(
        insightResult({
          isSuccess: true,
          isFetching: true,
          data: { kpis: [], charts: { modelBreakdown: [] } },
        })
      );
      act(() => {
        rerender(<FirstLaunchDashboard />);
      });
      act(() => {
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });

      expect(screen.queryByTestId("dashboard-loading")).toBeNull();
      expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
      expect(screen.getAllByText(REFRESHING_RE)).toHaveLength(1);
      expect(container.querySelectorAll('[aria-busy="true"]').length).toBe(0);
    } finally {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it("marks only the rows whose section is still answering for the previous range", () => {
    allInsightsLoaded();
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: true, isPlaceholderData: false, data: {} })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        isPlaceholderData: true,
        data: { charts: { activityHeatmap: LOCAL_HEATMAP } },
      })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        isPlaceholderData: true,
        data: {
          kpis: [],
          charts: {
            modelBreakdown: [],
            autonomyTrend: LOCAL_AUTONOMY_TREND,
          },
        },
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(staleForRow("prs")).toBe(false);
    expect(staleForRow("activity")).toBe(true);
    expect(staleForRow("models")).toBe(true);
    expect(staleForRow("stats")).toBe(true);
  });

  it("does not flash the indicator for a background refetch at the SAME range (e.g. the ~2s Recent-Sessions poll)", () => {
    vi.useFakeTimers();
    try {
      allInsightsLoaded();
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 5, items: [] } })
      );
      const { rerender } = renderDashboard();

      hooks.useDeliveryInsights.mockReturnValue(
        insightResult({ isSuccess: true, isFetching: true, data: {} })
      );
      hooks.useUtilizationInsights.mockReturnValue(
        insightResult({
          isSuccess: true,
          isFetching: true,
          data: { charts: {} },
        })
      );
      hooks.useAgentsInsights.mockReturnValue(
        insightResult({
          isSuccess: true,
          isFetching: true,
          data: { kpis: [], charts: { modelBreakdown: [] } },
        })
      );
      act(() => {
        rerender(<FirstLaunchDashboard />);
        vi.advanceTimersByTime(REFRESHING_ONSET_MS + 50);
      });

      expect(screen.queryByText(REFRESHING_RE)).toBeNull();
    } finally {
      vi.runOnlyPendingTimers();
      vi.useRealTimers();
    }
  });

  it("shows no refreshing indicator once every section has settled (not fetching)", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    const { container } = renderDashboard();

    expect(container.querySelectorAll('[aria-busy="true"]').length).toBe(0);
    expect(screen.queryByText(REFRESHING_RE)).toBeNull();
  });
});

function staleForRow(tour: string): boolean {
  const call = hooks.DashboardRowContent.mock.calls.findLast(
    ([props]) => props.row.tour === tour
  );
  if (!call) {
    throw new Error(`row ${tour} was not rendered`);
  }
  return call[0].stale === true;
}

function createInsightsSource(
  overrides: Partial<InsightsDataSource> = {}
): InsightsDataSource {
  return {
    availableScopes: [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getAgents: vi.fn(),
    getDelivery: vi.fn(),
    getUtilization: vi.fn(),
    ...overrides,
  };
}

type TourProps = Parameters<typeof Tour>[0];
