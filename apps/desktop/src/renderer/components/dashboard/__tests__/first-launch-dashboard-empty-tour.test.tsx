import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import type { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { tourSnapshot } from "@repo/app/onboarding/hooks/__tests__/guided-onboarding.test-helpers";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { dashboardOnboardedStorageKey } from "../dashboard-storage-keys";
import { FirstLaunchDashboard } from "../first-launch-dashboard";
import {
  guidedOnboardingStub,
  resetGuidedOnboardingStub,
} from "./guided-onboarding-stub";

type TourProps = Parameters<typeof Tour>[0];

const hooks = vi.hoisted(() => ({
  Tour: vi.fn<(props: TourProps) => void>(),
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  sessionImportInProgress: false,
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
  useDashboardSessionSource: () => ({
    ready: true,
    importInProgress: hooks.sessionImportInProgress,
    unavailable: false,
  }),
}));
vi.mock("@repo/app/insights/hooks/use-insights", () => ({
  insightsKeys: { all: ["insights"] },
  useDeliveryInsights: hooks.useDeliveryInsights,
  useUtilizationInsights: hooks.useUtilizationInsights,
  useAgentsInsights: hooks.useAgentsInsights,
}));
vi.mock("@tanstack/react-query", async () => ({
  ...(await vi.importActual<typeof import("@tanstack/react-query")>(
    "@tanstack/react-query"
  )),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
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
vi.mock("@repo/app/insights/components/overview/dashboard-rows", () => ({
  DashboardRowContent: () => <div data-testid="dashboard-row" />,
}));
vi.mock("@repo/app/shared/components/date-range-filter", () => ({
  DateRangeFilter: () => null,
}));
vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));
vi.mock("../dashboard-loading", () => ({ DashboardLoading: () => null }));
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

const REVEAL_DURATION_MS = 3600;
const ARM_DELAY_MS = 650;
const POPULATED_TOTAL = 5;
const EMPTY_STATE_TITLE = "No agent sessions yet";

function sessionsResult(total: number, dataUpdatedAt: number) {
  return {
    data: { total, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    isFetching: false,
    dataUpdatedAt,
  };
}

function insightResult(data: unknown) {
  return {
    isSuccess: true,
    isLoading: false,
    isError: false,
    isFetching: false,
    data,
  };
}

function insightsSource(): InsightsDataSource {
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

function mountDashboard(total: number, armAdvanceMs: number = ARM_DELAY_MS) {
  const result = render(<FirstLaunchDashboard />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsDataSourceProvider value={insightsSource()}>
          {children}
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    ),
  });
  act(() => {
    vi.advanceTimersByTime(REVEAL_DURATION_MS + 200);
  });
  landSessionPolls(result.rerender, total, 2, 4);
  act(() => {
    vi.advanceTimersByTime(armAdvanceMs);
  });
  return result;
}

function landSessionPolls(
  rerender: (ui: ReactElement) => void,
  total: number,
  from: number,
  to: number
) {
  for (let dataUpdatedAt = from; dataUpdatedAt <= to; dataUpdatedAt++) {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult(total, dataUpdatedAt)
    );
    act(() => {
      rerender(<FirstLaunchDashboard />);
    });
  }
}

function tourEverOpened(): boolean {
  return hooks.Tour.mock.calls.some(([props]) => props.active === true);
}

function emptyStateShown(): boolean {
  return screen.queryByText(EMPTY_STATE_TITLE) !== null;
}

function tourAnchorCount(): number {
  return document.querySelectorAll("[data-tour]").length;
}

function tourControlCount(): number {
  return document.querySelectorAll("[data-tour-btn]").length;
}

beforeEach(() => {
  vi.clearAllMocks();
  hooks.sessionImportInProgress = false;
  vi.useFakeTimers();
  stubLocalStorage();
  resetGuidedOnboardingStub();
  authState.status = DesktopAuthStatus.SignedOut;
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
  );
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
    () => document.body
  );
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible" as DocumentVisibilityState,
  });
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ kpis: [], charts: {} })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({ kpis: [], charts: {} })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({
      kpis: [],
      charts: {
        modelBreakdown: [],
      },
    })
  );
  hooks.useAgentSessions.mockReturnValue(sessionsResult(0, 1));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("FirstLaunchDashboard — arming over an empty dashboard (ISS-9992)", () => {
  it("opens no tour and spends no shot when the dashboard drew the empty state", () => {
    const { rerender } = mountDashboard(0);

    expect(emptyStateShown()).toBe(true);
    expect(tourAnchorCount()).toBe(0);
    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    landSessionPolls(rerender, 0, 5, 6);
    act(() => {
      vi.advanceTimersByTime(ARM_DELAY_MS);
    });

    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("mounts no Tour control on the branch that has nothing to tour", () => {
    mountDashboard(0);

    expect(emptyStateShown()).toBe(true);
    expect(tourAnchorCount()).toBe(0);
    expect(tourControlCount()).toBe(0);
  });

  it("draws the anchors the arm gates on once the dashboard has rows", () => {
    mountDashboard(POPULATED_TOTAL);

    expect(tourAnchorCount()).toBeGreaterThan(0);
    expect(tourControlCount()).toBe(0);
  });

  it("arms on a later launch of the same install once it has sessions", () => {
    const first = mountDashboard(0);
    expect(tourEverOpened()).toBe(false);
    first.unmount();

    mountDashboard(POPULATED_TOTAL);

    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("arms without a remount when sessions land mid-session", () => {
    const { rerender } = mountDashboard(0);
    expect(tourEverOpened()).toBe(false);

    landSessionPolls(rerender, POPULATED_TOTAL, 5, 5);
    act(() => {
      vi.advanceTimersByTime(ARM_DELAY_MS);
    });

    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("arms an install that has sessions exactly as it did before", () => {
    mountDashboard(POPULATED_TOTAL);

    expect(emptyStateShown()).toBe(false);
    expect(tourAnchorCount()).toBeGreaterThan(0);
    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("opens without a delay and keeps touring when more history starts importing", () => {
    const { rerender } = mountDashboard(POPULATED_TOTAL, 0);
    expect(tourEverOpened()).toBe(true);
    hooks.sessionImportInProgress = true;
    landSessionPolls(rerender, POPULATED_TOTAL, 5, 5);
    expect(emptyStateShown()).toBe(false);
    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("reports the deferral once for a run parked on the tour phase", () => {
    guidedOnboardingStub.snapshot = tourSnapshot();

    const { rerender } = mountDashboard(0);

    expect(tourEverOpened()).toBe(false);
    expect(
      guidedOnboardingStub.transitions.map((entry) => entry.event)
    ).toEqual([{ type: OnboardingEvent.DeferTour }]);

    hooks.sessionImportInProgress = true;
    landSessionPolls(rerender, 0, 5, 5);
    expect(emptyStateShown()).toBe(false);

    hooks.sessionImportInProgress = false;
    landSessionPolls(rerender, 0, 6, 6);
    expect(emptyStateShown()).toBe(true);

    expect(guidedOnboardingStub.transitions).toHaveLength(1);
  });

  it("reports nothing at all while the page is still loading", () => {
    guidedOnboardingStub.snapshot = tourSnapshot();
    hooks.sessionImportInProgress = true;

    const { rerender } = mountDashboard(0);

    expect(emptyStateShown()).toBe(false);
    expect(tourEverOpened()).toBe(false);
    expect(guidedOnboardingStub.transitions).toHaveLength(0);

    hooks.sessionImportInProgress = false;
    landSessionPolls(rerender, 0, 5, 5);

    expect(emptyStateShown()).toBe(true);
    expect(
      guidedOnboardingStub.transitions.map((entry) => entry.event)
    ).toEqual([{ type: OnboardingEvent.DeferTour }]);
  });
});
