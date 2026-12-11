import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  InsightsScope,
  InsightsSection,
  type UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";
import {
  type SettingsLocalSyncPolicyProjection,
  settingsLocalSyncPolicyReady,
} from "@repo/api/src/types/settings-host-capabilities";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { SettingsHostAdapterProvider } from "@repo/app/shared/settings-host/provider";
import { webSettingsHostAdapter } from "@repo/app/shared/settings-host/settings-host-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { DASHBOARD_SYNC_OFF_DESCRIPTION } from "../dashboard-sync-off-copy";
import { FirstLaunchDashboard } from "../first-launch-dashboard";

const RANGE_EMPTY_TITLE = "No matching sessions";
const SHOW_ALL_TIME = "Show all time";
const NEVER_SYNCED_TITLE = "No agent sessions yet";

const hooks = vi.hoisted(() => ({
  Tour: vi.fn<(props: { active: boolean }) => void>(),
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),

  sessionSource: {
    value: {
      ready: true,
      importInProgress: false,
      unavailable: false,
      localStatus: "ready",
    },
  },
}));

const appCoreMode = vi.hoisted(() => ({ value: "local" }));
const allTimeUtilization = { sessions: 0 };
vi.mock(
  "../../../shared-agent-sessions/desktop-app-core-provider",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../shared-agent-sessions/desktop-app-core-provider")
    >()),
    useDesktopAppCoreMode: () => appCoreMode.value,
  })
);

const authState = vi.hoisted(() => ({
  status: "" as string,
  userId: null as string | null,
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: {
      status: authState.status,
      userId: authState.userId,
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
const range = vi.hoisted(() => ({
  value: "7d" as string,
  setDateRange: vi.fn<(next: string) => void>(),
}));
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: range.value,
    setDateRange: range.setDateRange,
    period: range.value === "all" ? "all" : "7",
    periodLabel: "Last 7 days",
    deltaLabel: "WoW",
  }),
}));
vi.mock("@repo/app/insights/components/overview/dashboard-rows", () => ({
  DashboardRowContent: () => <div data-testid="dashboard-row" />,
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
vi.mock("../layout/page-shell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../layout/page-shell")>()),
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
}));

vi.mock("@repo/app/onboarding/hooks/use-guided-onboarding", async () => {
  const { guidedOnboardingStubModule } = await import(
    "./guided-onboarding-stub"
  );
  return guidedOnboardingStubModule();
});
function insightResult(data: unknown) {
  return {
    isSuccess: true,
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    data,

    refetch: vi.fn(() => Promise.resolve({ isSuccess: true, data })),
  };
}

function insightsWithWindowSessions(windowSessions: number | null) {
  const loaded = { kpis: [], charts: { modelBreakdown: [] } };
  hooks.useDeliveryInsights.mockReturnValue(insightResult(loaded));
  hooks.useAgentsInsights.mockReturnValue(insightResult(loaded));
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({
      ...loaded,
      kpis:
        windowSessions === null
          ? []
          : [{ key: "sessions", value: windowSessions }],
    })
  );
}

function allTimeSessions(total: number) {
  allTimeUtilization.sessions = total;
  hooks.useAgentSessions.mockReturnValue({
    data: { total, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    isFetching: false,
    dataUpdatedAt: 2,
  });
}

// ISS-15114: this device's recorded sync level, and the local count of the
// viewer's own in-range sessions.
const syncPolicy = vi.hoisted(() => ({
  read: vi.fn<() => Promise<SettingsLocalSyncPolicyProjection>>(),
}));
const localSessionsList = vi.fn();

function createInsightsSource(): InsightsDataSource {
  return {
    availableScopes:
      appCoreMode.value === DesktopAppCoreMode.Cloud
        ? [InsightsScope.Me, InsightsScope.Org]
        : [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getAgents: vi.fn(),
    getDelivery: vi.fn(),
    getUtilization: vi.fn(() =>
      Promise.resolve({
        charts: {},
        kpis: [{ key: "sessions", value: allTimeUtilization.sessions }],
      } as unknown as UtilizationInsightsResponse)
    ),
  };
}

function renderDashboard() {
  hooks.useAgentSessions.mockReturnValueOnce({
    data: { total: 0, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    isFetching: false,
    dataUpdatedAt: 1,
  });
  const result = render(<FirstLaunchDashboard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <NavigationProvider adapter={createMemoryNavigation().adapter}>
        <SettingsHostAdapterProvider
          adapter={{
            ...webSettingsHostAdapter,
            localSyncPolicy: { read: syncPolicy.read, write: vi.fn() },
          }}
        >
          <FeatureFlagAdapterProvider
            adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
          >
            <InsightsDataSourceProvider value={createInsightsSource()}>
              {children}
            </InsightsDataSourceProvider>
          </FeatureFlagAdapterProvider>
        </SettingsHostAdapterProvider>
      </NavigationProvider>
    ),
  });
  act(() => {
    result.rerender(<FirstLaunchDashboard />);
  });
  return result;
}

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

describe("FirstLaunchDashboard when the range hides sessions (ISS-11927)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appCoreMode.value = DesktopAppCoreMode.Local;
    authState.status = DesktopAuthStatus.SignedOut;
    authState.userId = null;
    range.value = "7d";
    syncPolicy.read.mockResolvedValue(
      settingsLocalSyncPolicyReady(DataSyncLevel.Full)
    );
    localSessionsList.mockResolvedValue({ items: [], total: 0 });
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { agentSessionsApi: { list: localSessionsList } },
    });
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: false,
      unavailable: false,
      localStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("draws the date-range empty instead of zeroed tiles", async () => {
    allTimeSessions(29);
    insightsWithWindowSessions(0);

    renderDashboard();

    expect(await screen.findByText(RANGE_EMPTY_TITLE)).toBeDefined();
    expect(screen.queryByTestId("dashboard-row")).toBeNull();
    expect(screen.queryByText(NEVER_SYNCED_TITLE)).toBeNull();
  });

  it("widens the range to all time from Show all time", async () => {
    allTimeSessions(29);
    insightsWithWindowSessions(0);
    renderDashboard();

    fireEvent.click(await screen.findByRole("button", { name: SHOW_ALL_TIME }));

    expect(range.setDateRange).toHaveBeenCalledWith("all");
  });

  it("draws the rows on All time, where nothing is hidden", () => {
    range.value = "all";
    allTimeSessions(29);
    insightsWithWindowSessions(0);

    renderDashboard();

    expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
    expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
  });

  describe("in cloud mode", () => {
    type SessionFilters = { countOnly?: boolean; viewerScope?: string };

    function cloudSessions({
      org,
      viewer,
    }: {
      org: number;
      viewer: number;
    }): void {
      hooks.useAgentSessions.mockImplementation((filters: SessionFilters) => ({
        data: { total: filters.countOnly ? viewer : org, items: [] },
        isLoading: false,
        isSuccess: true,
        isError: false,
        isFetching: false,
        dataUpdatedAt: 2,
      }));
    }

    beforeEach(() => {
      appCoreMode.value = DesktopAppCoreMode.Cloud;
    });

    it("does not offer Show all time when only a teammate has sessions", () => {
      cloudSessions({ org: 29, viewer: 0 });
      insightsWithWindowSessions(0);

      renderDashboard();

      expect(hooks.useAgentSessions).toHaveBeenCalledWith(
        expect.objectContaining({ countOnly: true, viewerScope: "self" }),
        { enabled: true }
      );
      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
      expect(screen.queryByRole("button", { name: SHOW_ALL_TIME })).toBeNull();
    });

    it("offers it when the viewer's own sessions predate the range", async () => {
      cloudSessions({ org: 29, viewer: 4 });
      insightsWithWindowSessions(0);

      renderDashboard();

      // ISS-15114: held in loading until this device's sync policy answers.
      expect(await screen.findByText(RANGE_EMPTY_TITLE)).toBeDefined();
    });

    /**
     * ISS-15114: with this device's sync Off, the range empty told a reader
     * whose sessions for the range are on this Mac that none were active.
     */
    describe("with this device's sync Off", () => {
      beforeEach(() => {
        authState.status = DesktopAuthStatus.Authenticated;
        authState.userId = "user-viewer";
        syncPolicy.read.mockResolvedValue(
          settingsLocalSyncPolicyReady(DataSyncLevel.Off)
        );
        localSessionsList.mockResolvedValue({ items: [], total: 5 });
      });

      it("explains sync Off and links to the Connected Devices sync section", async () => {
        cloudSessions({ org: 29, viewer: 4 });
        insightsWithWindowSessions(0);

        renderDashboard();

        expect(
          await screen.findByText(DASHBOARD_SYNC_OFF_DESCRIPTION)
        ).toBeDefined();
        expect(
          screen
            .getByRole("link", { name: "Open sync settings" })
            .getAttribute("href")
        ).toBe("/settings?panel=connected-devices&intent=sync-policy");
        expect(
          screen.queryByRole("button", { name: SHOW_ALL_TIME })
        ).toBeNull();
        expect(localSessionsList).toHaveBeenCalledWith(
          expect.objectContaining({ countOnly: true, userId: "user-viewer" })
        );
      });

      it("keeps the range empty when this Mac holds none of the viewer's sessions for the range", async () => {
        localSessionsList.mockResolvedValue({ items: [], total: 0 });
        cloudSessions({ org: 29, viewer: 4 });
        insightsWithWindowSessions(0);

        renderDashboard();

        expect(
          await screen.findByRole("button", { name: SHOW_ALL_TIME })
        ).toBeDefined();
        expect(screen.queryByText(DASHBOARD_SYNC_OFF_DESCRIPTION)).toBeNull();
      });

      it("does not apply to the Organization scope", async () => {
        cloudSessions({ org: 29, viewer: 4 });
        insightsWithWindowSessions(0);
        renderDashboard();
        await screen.findByText(DASHBOARD_SYNC_OFF_DESCRIPTION);

        fireEvent.click(screen.getByText("Organization"));

        await waitFor(() =>
          expect(screen.queryByText(DASHBOARD_SYNC_OFF_DESCRIPTION)).toBeNull()
        );
      });

      it("draws the rows when the cloud has the viewer's sessions for the range", () => {
        cloudSessions({ org: 29, viewer: 4 });
        insightsWithWindowSessions(3);

        renderDashboard();

        expect(screen.queryByText(DASHBOARD_SYNC_OFF_DESCRIPTION)).toBeNull();
        expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(
          0
        );
        expect(localSessionsList).not.toHaveBeenCalled();
      });
    });
  });

  it("draws the rows when the selected range has sessions", () => {
    allTimeSessions(29);
    insightsWithWindowSessions(3);

    renderDashboard();

    expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
    expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
  });
});
