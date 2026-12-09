import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  DESKTOP_PARSING_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_DESCRIPTION,
  DESKTOP_RECENT_SESSIONS_TITLE,
  DESKTOP_SYNCED_SESSIONS_DESCRIPTION,
  DESKTOP_SYNCED_SESSIONS_TITLE,
  WEB_RECENT_SESSIONS_TITLE,
} from "@repo/app/insights/components/overview/recent-sessions-copy";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { FirstLaunchDashboard } from "../first-launch-dashboard";

const EMPTY_STATE_TEXT = "No agent sessions yet";
const RECENT_SESSIONS_FAILURE_TEXT =
  "Recent sessions are temporarily unavailable.";
const ANALYZING_TEXT = /Analyzing locally/;
const LOCAL_ALL_TIME_RE = /all time.*on this device/i;
const SYNCED_ALL_TIME_RE = /all time.*synced agent runs/i;
const ZERO_SESSIONS_RE = /0 sessions/;

const hooks = vi.hoisted(() => ({
  Tour: vi.fn<(props: { active: boolean }) => void>(),
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  sessionSource: {
    value: { ready: true, importInProgress: false, unavailable: false },
  },
}));

const appCoreMode = vi.hoisted(() => ({ value: "local" }));
vi.mock(
  "../../../shared-agent-sessions/desktop-app-core-provider",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../../shared-agent-sessions/desktop-app-core-provider")
    >()),
    useDesktopAppCoreMode: () => appCoreMode.value,
  })
);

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
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: "30d",
    setDateRange: vi.fn(),
    period: "30d",
    periodLabel: "Last 30 days",
    deltaLabel: "vs. prior 30 days",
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

function insightResult(overrides: Record<string, unknown> = {}) {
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
  const loaded = { kpis: [], charts: { modelBreakdown: [] } };
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: loaded })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: loaded })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({ isSuccess: true, data: loaded })
  );
}

function createInsightsSource(): InsightsDataSource {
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
  };
}

function landSessionsPoll(
  rerender: (ui: ReactElement) => void,
  overrides: Partial<SessionsFixture> = {}
) {
  currentSessionsFixture = {
    ...currentSessionsFixture,
    dataUpdatedAt: currentSessionsFixture.dataUpdatedAt + 1,
    ...overrides,
  };
  hooks.useAgentSessions.mockReturnValue(currentSessionsFixture);
  act(() => {
    rerender(<FirstLaunchDashboard />);
  });
}

function landFreshSessionsPoll(rerender: (ui: ReactElement) => void) {
  landSessionsPoll(rerender);
}

function renderDashboard() {
  const result = render(<FirstLaunchDashboard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsDataSourceProvider value={createInsightsSource()}>
          {children}
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    ),
  });
  landFreshSessionsPoll(result.rerender);
  return result;
}

describe("FirstLaunchDashboard unsettled zero (ISS-6002)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appCoreMode.value = DesktopAppCoreMode.Local;
    authState.status = DesktopAuthStatus.SignedOut;
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(sessionsResult());
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: false,
      unavailable: false,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    [
      DesktopAppCoreMode.Local,
      false,
      DESKTOP_RECENT_SESSIONS_TITLE,
      DESKTOP_RECENT_SESSIONS_DESCRIPTION,
      LOCAL_ALL_TIME_RE,
    ],
    [
      DesktopAppCoreMode.Local,
      true,
      DESKTOP_RECENT_SESSIONS_TITLE,
      DESKTOP_PARSING_SESSIONS_DESCRIPTION,
      LOCAL_ALL_TIME_RE,
    ],
    [
      DesktopAppCoreMode.Cloud,
      false,
      DESKTOP_SYNCED_SESSIONS_TITLE,
      DESKTOP_SYNCED_SESSIONS_DESCRIPTION,
      SYNCED_ALL_TIME_RE,
    ],
    [
      DesktopAppCoreMode.Cloud,
      true,
      DESKTOP_SYNCED_SESSIONS_TITLE,
      DESKTOP_SYNCED_SESSIONS_DESCRIPTION,
      SYNCED_ALL_TIME_RE,
    ],
  ])(
    "discloses the all-time window in %s mode while parsing is %s",
    (mode, parsing, title, caption, semanticCopy) => {
      appCoreMode.value = mode;
      hooks.sessionSource.value.importInProgress = parsing;
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 12, items: [] } })
      );

      renderDashboard();

      expect(screen.getByText(title).textContent).toBe(title);
      expect(screen.queryByText(WEB_RECENT_SESSIONS_TITLE)).toBeNull();
      const otherTitle =
        mode === DesktopAppCoreMode.Cloud
          ? DESKTOP_RECENT_SESSIONS_TITLE
          : DESKTOP_SYNCED_SESSIONS_TITLE;
      expect(screen.queryByText(otherTitle)).toBeNull();
      expect(screen.getByText(caption).textContent).toMatch(semanticCopy);
      if (mode === DesktopAppCoreMode.Local) {
        expect(screen.getByText(caption).textContent).not.toContain("latest");
      }
      expect(hooks.useAgentSessions).toHaveBeenCalled();
      for (const [query] of hooks.useAgentSessions.mock.calls.filter(
        ([q]) => (q as { countOnly?: boolean })?.countOnly !== true
      )) {
        expect(query).toEqual({ limit: 8 });
      }
    }
  );

  it("does not claim an empty install while the local store is still opening", () => {
    hooks.sessionSource.value = {
      ready: false,
      importInProgress: false,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
  });

  it("draws parsed rows while a live import continues", () => {
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: true,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 10, items: [] } })
    );
    renderDashboard();

    expect(screen.getAllByTestId("dashboard-row").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
  });

  it("does not claim an empty install while the session read is still in flight", () => {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: undefined, isLoading: true, isSuccess: false })
    );

    renderDashboard();

    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
    expect(screen.getByTestId("dashboard-loading")).toBeDefined();
  });

  it("shows the recent-sessions failure, not an empty install, when the session read fails", () => {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: undefined, isError: true, isSuccess: false })
    );

    renderDashboard();

    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
    expect(screen.getByText(RECENT_SESSIONS_FAILURE_TEXT)).toBeDefined();
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
  });

  it("clears the skeleton when the local session source is unavailable", () => {
    hooks.sessionSource.value = {
      ready: false,
      importInProgress: true,
      unavailable: true,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByText(EMPTY_STATE_TEXT)).toBeNull();
    expect(screen.getByText(RECENT_SESSIONS_FAILURE_TEXT)).toBeDefined();
  });

  it("reports the empty state once a fresh read on a proven-up store returns zero", () => {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeDefined();
    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
  });

  it("does not announce a session count before one is known", () => {
    hooks.sessionSource.value = {
      ready: false,
      importInProgress: false,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 0, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByText(ZERO_SESSIONS_RE)).toBeNull();
  });

  it("does not announce a session count when the first read failed on a ready source", () => {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: undefined, isError: true, isSuccess: false })
    );

    renderDashboard();

    expect(screen.queryByText(ZERO_SESSIONS_RE)).toBeNull();
  });

  it("stops analyzing once rows are in hand, even if the readiness probe latches", () => {
    hooks.sessionSource.value = {
      ready: false,
      importInProgress: false,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 12, items: [] } })
    );

    renderDashboard();

    expect(screen.queryByTestId("dashboard-loading")).toBeNull();
    expect(screen.queryByText(ANALYZING_TEXT)).toBeNull();
    expect(screen.getByText(DESKTOP_RECENT_SESSIONS_DESCRIPTION)).toBeDefined();
  });
});
