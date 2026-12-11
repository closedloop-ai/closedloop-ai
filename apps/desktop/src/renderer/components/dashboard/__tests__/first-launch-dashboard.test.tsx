import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  ALL_ROW_DATA,
  expectedRowTours,
  NO_ROW_DATA,
  renderedRowTours,
} from "@repo/app/insights/components/overview/__tests__/dashboard-row-visibility-contract";
import { DASHBOARD_ROWS } from "@repo/app/insights/components/overview/dashboard-tiles";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import {
  DASHBOARD_PAGE_DESCRIPTION,
  DASHBOARD_PAGE_TITLE,
} from "@repo/app/insights/lib/dashboard-header-copy";
import type { InsightsTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import { getTile } from "@repo/app/insights/lib/tile-catalog";
import type { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";

import { FirstLaunchDashboard } from "../first-launch-dashboard";

const PROMOTED_SKELETON_ACTIVITY_EMPTY = "No activity yet";
const PROMOTED_SKELETON_PR_THROUGHPUT = "PR throughput";
const _REFRESHING_RE = /refreshing/i;

type AiImpactSlotPropsForTest = {
  sectionLoading: Record<string, boolean>;
  sectionFailed: Record<string, boolean>;
  sectionStale: Record<string, boolean>;
};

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
  AiImpactSlot: vi.fn<(props: AiImpactSlotPropsForTest) => void>(),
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
const dashboardRange = { isPending: false, period: "30d" };
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: "30d",
    isPending: dashboardRange.isPending,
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
vi.mock(
  "@repo/app/insights/components/overview/ai-impact-slot",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/insights/components/overview/ai-impact-slot")
      >();
    return {
      ...actual,
      AiImpactSlot: (props: AiImpactSlotPropsForTest) => {
        hooks.AiImpactSlot(props);
        return actual.AiImpactSlot(
          props as Parameters<typeof actual.AiImpactSlot>[0]
        );
      },
    };
  }
);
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

function renderDashboard(sourceOverrides: Partial<InsightsDataSource> = {}) {
  const source = createInsightsSource(sourceOverrides);
  const result = render(<FirstLaunchDashboard />, {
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
  landFreshSessionsPoll(result.rerender);
  return { ...result, source };
}

beforeEach(() => {
  authState.status = DesktopAuthStatus.SignedOut;
});

describe("FirstLaunchDashboard view-state machine", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dashboardRange.isPending = false;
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

  it("holds the loading treatment until every insights section resolves", () => {
    allInsightsLoaded();
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false })
    );

    renderDashboard();

    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
    expect(screen.queryByText("No agent sessions yet")).toBeNull();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
  });

  it("reads no insights until the reader's window has settled, then reads them", () => {
    allInsightsLoaded();
    dashboardRange.isPending = true;
    const view = renderDashboard();
    const enabledArgs = () =>
      [
        hooks.useDeliveryInsights,
        hooks.useUtilizationInsights,
        hooks.useAgentsInsights,
      ].map((hook) => hook.mock.lastCall?.[3]);
    expect(enabledArgs()).toEqual([false, false, false]);

    dashboardRange.isPending = false;
    view.rerender(<FirstLaunchDashboard />);
    expect(enabledArgs()).toEqual([true, true, true]);
  });

  it("renders the shared dashboard title and description in the page header", () => {
    allInsightsLoaded();

    renderDashboard();

    expect(
      screen.getByRole("heading", { level: 1, name: DASHBOARD_PAGE_TITLE })
    ).toBeDefined();
    expect(screen.getByText(DASHBOARD_PAGE_DESCRIPTION)).toBeDefined();
  });

  it("renders the empty state once analytics load with no local sessions", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.getByText("No agent sessions yet")).toBeDefined();
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
    expect(screen.queryByText("Computed on this device")).toBeNull();
  });

  it("mounts the promoted dashboard skeleton on the empty branch", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.getByText(PROMOTED_SKELETON_ACTIVITY_EMPTY)).toBeDefined();
    expect(screen.getByText(PROMOTED_SKELETON_PR_THROUGHPUT)).toBeDefined();
    expect(screen.getByText("No agent sessions yet")).toBeDefined();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
  });

  it("renders every dashboard row once analytics load and sessions exist", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(DASHBOARD_ROWS.length).toBeGreaterThan(0);
    const frustrationRows = DASHBOARD_ROWS.filter(
      (row) => row.tour === "frustration"
    ).length;
    expect(frustrationRows).toBe(1);
    expect(screen.getAllByTestId("dashboard-row")).toHaveLength(
      DASHBOARD_ROWS.length - frustrationRows
    );
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByText("No agent sessions yet")).toBeNull();
  });

  it("emits the six tour-step anchors once analytics load and sessions exist", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    for (const anchor of [
      DashboardTourAnchor.Stats,
      DashboardTourAnchor.Impact,
      DashboardTourAnchor.Activity,
      DashboardTourAnchor.Sessions,
      DashboardTourAnchor.Models,
      DashboardTourAnchor.Prs,
    ]) {
      expect(document.querySelector(`[data-tour="${anchor}"]`)).not.toBeNull();
    }
  });

  it.each([
    ["none", NO_ROW_DATA],
    ["all", ALL_ROW_DATA],
  ])(
    "renders exactly the rows the shared rule keeps when %s of the row data is present",
    (_label, payloads) => {
      hooks.useDeliveryInsights.mockReturnValue(
        insightResult({ isSuccess: true, data: payloads.delivery })
      );
      hooks.useUtilizationInsights.mockReturnValue(
        insightResult({ isSuccess: true, data: payloads.utilization })
      );
      hooks.useAgentsInsights.mockReturnValue(
        insightResult({ isSuccess: true, data: payloads.agents })
      );
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 5, items: [] } })
      );

      renderDashboard();

      expect(renderedRowTours(document)).toEqual(expectedRowTours(payloads));
    }
  );

  it("keeps Recent Sessions when the activity row is dropped for lack of a heatmap", () => {
    allInsightsLoaded();
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({ isSuccess: true, data: { kpis: [], charts: {} } })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(
      document.querySelector(`[data-tour="${DashboardTourAnchor.Activity}"]`)
    ).toBeNull();
    expect(
      document.querySelector(`[data-tour="${DashboardTourAnchor.Sessions}"]`)
    ).not.toBeNull();
  });

  it("mounts the AI Impact card with no feature flags enabled", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(screen.getByText("AI Impact")).toBeDefined();
  });

  it("renders the frustration row (with its series) once the Agents section returns a frustrationTrend (T5/T20)", () => {
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: true, data: {} })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: { charts: { activityHeatmap: LOCAL_HEATMAP } },
      })
    );
    const frustrationTrend = {
      series: [{ key: "frustration", label: "Frustration" }],
      points: [{ date: "2026-06-08", values: { frustration: 42 } }],
    };
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: {
          kpis: [],
          charts: {
            modelBreakdown: [],
            autonomyTrend: LOCAL_AUTONOMY_TREND,
            frustrationTrend,
          },
        },
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(screen.getAllByTestId("dashboard-row")).toHaveLength(
      DASHBOARD_ROWS.length
    );
    const frustrationProps = hooks.DashboardRowContent.mock.calls.find(
      ([props]) => props.row.tour === "frustration"
    )?.[0];
    expect(frustrationProps?.frustrationSeries).toEqual(frustrationTrend);
  });

  it("threads provider-owned GitHub gating into the empty skeleton", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard({
      getTileAvailability: () => ({ state: BranchKpiState.Gated }),
      githubConnect: {
        action: GitHubConnectAction.Connect,
        onConnect: vi.fn(),
      },
    });

    expect(screen.getByText(PROMOTED_SKELETON_ACTIVITY_EMPTY)).toBeDefined();
    expect(
      screen.getAllByText(
        GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].cardCtaLabel ??
          GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].ctaLabel
      ).length
    ).toBeGreaterThan(0);
  });

  it("passes provider-owned GitHub gating and connect action to dashboard rows", () => {
    const onConnectGitHub = vi.fn();
    const getTileAvailability = vi.fn(() => ({
      state: BranchKpiState.Gated,
    }));
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard({
      getTileAvailability,
      githubConnect: {
        action: GitHubConnectAction.Connect,
        onConnect: onConnectGitHub,
      },
    });

    const statsProps = hooks.DashboardRowContent.mock.calls.find(
      ([props]) => props.row.tour === "stats"
    )?.[0];
    const mergedTile = getTile("kpi:merged");
    if (!(statsProps && mergedTile)) {
      throw new Error("Expected stats row props and merged KPI tile");
    }
    expect(statsProps.getTileAvailability?.(mergedTile)).toEqual({
      state: BranchKpiState.Gated,
    });
    expect(getTileAvailability).toHaveBeenCalledWith({
      tileId: mergedTile.id,
      section: InsightsSection.Delivery,
      scope: InsightsScope.Me,
    });

    statsProps.githubConnect?.onConnect?.();

    expect(onConnectGitHub).toHaveBeenCalledTimes(1);
  });

  it("threads both model spend and token series into the Model Usage row (FEA-3497)", () => {
    const modelUsageOverTime = { points: [], series: [] };
    const modelTokensOverTime = { points: [], series: [] };
    allInsightsLoaded();
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({
        isSuccess: true,
        data: {
          kpis: [],
          charts: {
            modelBreakdown: [],
            modelUsageOverTime,
            modelTokensOverTime,
          },
        },
      })
    );
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    const modelsProps = hooks.DashboardRowContent.mock.calls.find(
      ([props]) => props.row.tour === "models"
    )?.[0];
    if (!modelsProps) {
      throw new Error("Expected a Model Usage (models) dashboard row");
    }
    expect(modelsProps.modelSeries).toBe(modelUsageOverTime);
    expect(modelsProps.modelTokenSeries).toBe(modelTokensOverTime);
  });

  it("omits the removed local-computation badge while the session feed is loading", () => {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: undefined, isLoading: true })
    );
    hooks.useDeliveryInsights.mockReturnValue(
      insightResult({ isSuccess: false })
    );
    hooks.useUtilizationInsights.mockReturnValue(
      insightResult({ isSuccess: false })
    );
    hooks.useAgentsInsights.mockReturnValue(
      insightResult({ isSuccess: false })
    );

    renderDashboard();

    expect(screen.queryByText("Computed on this device")).toBeNull();
  });

  it("omits the settled local-computation badge in the ready state", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByText("Computed on this device")).toBeNull();
  });

  it("surfaces the recent-sessions error fallback inside the ready state", () => {
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] }, isError: true })
    );

    renderDashboard();

    expect(
      screen.getByText("Recent sessions are temporarily unavailable.")
    ).toBeDefined();
    expect(screen.queryByTestId("synced-sessions-table")).toBeNull();
  });
});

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

describe("FirstLaunchDashboard AI Impact handoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dashboardRange.period = "30d";
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 3, items: [{ id: "s0" }] } })
    );
    allInsightsLoaded();
  });

  it("hands the slot a sectionFailed record at all, keyed for every section", () => {
    renderDashboard();

    const props = hooks.AiImpactSlot.mock.calls.at(-1)?.[0];
    expect(props?.sectionFailed).toEqual({
      [InsightsSection.Delivery]: false,
      [InsightsSection.Utilization]: false,
      [InsightsSection.Agents]: false,
    });
  });

  it("hands the slot loading and stale records keyed for every section too", () => {
    renderDashboard();

    const props = hooks.AiImpactSlot.mock.calls.at(-1)?.[0];
    const allFalse = {
      [InsightsSection.Delivery]: false,
      [InsightsSection.Utilization]: false,
      [InsightsSection.Agents]: false,
    };
    expect(props?.sectionLoading).toEqual(allFalse);
    expect(props?.sectionStale).toEqual(allFalse);
  });
});
