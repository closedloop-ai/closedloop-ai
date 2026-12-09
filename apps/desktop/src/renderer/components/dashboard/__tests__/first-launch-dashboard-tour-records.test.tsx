import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { stubMeasuredSize } from "@repo/app/onboarding/components/dashboard-tour/__tests__/dashboard-tour.test-helpers";
import type { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { TourCloseReason } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-types";
import {
  dashboardAvailableSnapshot,
  readySnapshot,
  tourSnapshot,
} from "@repo/app/onboarding/hooks/__tests__/guided-onboarding.test-helpers";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../dashboard-storage-keys";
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
  sessionSource: { ready: true, importInProgress: false, unavailable: false },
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
  useDashboardSessionSource: () => hooks.sessionSource,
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

function sessionsResult(dataUpdatedAt: number, total = 5) {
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

function renderDashboard(sessionsTotal = 5) {
  hooks.useAgentSessions.mockReturnValue(sessionsResult(1, sessionsTotal));
  const source = insightsSource();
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
  driveToArmable(result.rerender, sessionsTotal);
  return result;
}

function driveToArmable(
  rerender: (ui: ReactElement) => void,
  sessionsTotal: number
) {
  act(() => {
    vi.advanceTimersByTime(REVEAL_DURATION_MS + 200);
  });
  for (let dataUpdatedAt = 2; dataUpdatedAt <= 4; dataUpdatedAt++) {
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult(dataUpdatedAt, sessionsTotal)
    );
    act(() => {
      rerender(<FirstLaunchDashboard />);
    });
  }
  act(() => {
    vi.advanceTimersByTime(ARM_DELAY_MS);
  });
}

function tourEverOpened(): boolean {
  return hooks.Tour.mock.calls.some(([props]) => props.active === true);
}

function measureRenderedAnchors(): number {
  const anchors = document.querySelectorAll<HTMLElement>("[data-tour]");
  for (const anchor of anchors) {
    stubMeasuredSize(anchor, { width: 400, height: 120 });
  }
  return anchors.length;
}

function openedStepKeys(): string[] {
  const opened = hooks.Tour.mock.calls.at(-1)?.[0];
  return (opened?.resolveSteps() ?? []).map((step) => step.sel);
}

beforeEach(() => {
  vi.clearAllMocks();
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
  hooks.useAgentSessions.mockReturnValue(sessionsResult(1));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
});

describe("FirstLaunchDashboard — reconciling the two tour-seen records", () => {
  it("does not re-open a tour the reader already finished on another device", () => {
    guidedOnboardingStub.snapshot = readySnapshot({ tourCompleted: true });

    renderDashboard();

    expect(localStorage.getItem(dashboardTourSeenStorageKey)).toBeNull();
    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("still opens for a run that has not recorded the tour", () => {
    guidedOnboardingStub.snapshot = readySnapshot({ tourCompleted: false });

    renderDashboard();

    expect(tourEverOpened()).toBe(true);
  });

  it("suppresses locally with no run to read at all", () => {
    guidedOnboardingStub.snapshot = undefined;
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    renderDashboard();

    expect(tourEverOpened()).toBe(false);
    expect(guidedOnboardingStub.transitions).toEqual([]);
  });

  it("still runs its own tour when nothing has said the tour is over", () => {
    guidedOnboardingStub.snapshot = undefined;

    renderDashboard();

    expect(tourEverOpened()).toBe(true);
  });

  it("still runs its own tour for a run parked short of the tour phase", () => {
    guidedOnboardingStub.snapshot = dashboardAvailableSnapshot();

    renderDashboard();

    expect(tourEverOpened()).toBe(true);
  });

  it("waits out a read still in flight rather than guessing either way", () => {
    guidedOnboardingStub.read = false;
    guidedOnboardingStub.snapshot = readySnapshot({ tourCompleted: true });

    const { rerender } = renderDashboard();

    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    guidedOnboardingStub.read = true;
    act(() => {
      rerender(<FirstLaunchDashboard />);
    });
    act(() => {
      vi.advanceTimersByTime(ARM_DELAY_MS);
    });

    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("runs its own tour when the read was never issued at all", () => {
    guidedOnboardingStub.identityReady = false;
    guidedOnboardingStub.snapshot = readySnapshot({ tourCompleted: true });

    renderDashboard();

    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("tells the server when the reader finishes the tour on this device", () => {
    guidedOnboardingStub.snapshot = tourSnapshot();

    renderDashboard();
    const opened = hooks.Tour.mock.calls.at(-1)?.[0];
    expect(opened?.active).toBe(true);
    act(() => {
      opened?.onClose(TourCloseReason.Done);
    });

    expect(localStorage.getItem(dashboardTourSeenStorageKey)).toBe("1");
    expect(
      guidedOnboardingStub.transitions.map((entry) => entry.event)
    ).toEqual([{ type: OnboardingEvent.FinishTour }]);
  });

  it("tells the server even though the run never routed the reader to the tour", () => {
    guidedOnboardingStub.snapshot = dashboardAvailableSnapshot();

    renderDashboard();
    const opened = hooks.Tour.mock.calls.at(-1)?.[0];
    expect(opened?.active).toBe(true);
    act(() => {
      opened?.onClose(TourCloseReason.Done);
    });

    expect(
      guidedOnboardingStub.transitions.map((entry) => entry.event)
    ).toEqual([{ type: OnboardingEvent.FinishTour }]);
    expect(guidedOnboardingStub.transitions[0]?.snapshot.state.phase).toBe(
      OnboardingPhase.DashboardAvailable
    );
  });
});

describe("FirstLaunchDashboard — a guest first launch (ISS-9728)", () => {
  it("offers a guest with no record the canonical anchored beats", () => {
    renderDashboard();

    expect(measureRenderedAnchors()).toBeGreaterThan(0);
    expect(tourEverOpened()).toBe(true);
    expect(openedStepKeys()).toEqual([
      "stats",
      "impact",
      "sessions",
      "models",
      "prs",
    ]);
  });

  it("does not offer it to a guest whose record says they dismissed it", () => {
    localStorage.setItem(dashboardTourSeenStorageKey, DASHBOARD_FLAG_SET);

    renderDashboard();

    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });

  it("treats a record it cannot read as a first run, and leaves it alone", () => {
    localStorage.setItem(dashboardTourSeenStorageKey, '{"seen":true}');

    renderDashboard();

    expect(tourEverOpened()).toBe(true);
    expect(localStorage.getItem(dashboardTourSeenStorageKey)).toBe(
      '{"seen":true}'
    );
  });

  it("defers rather than spending the tour on a guest whose dashboard drew no rows", () => {
    renderDashboard(0);

    expect(measureRenderedAnchors()).toBe(0);
    expect(tourEverOpened()).toBe(false);
    expect(localStorage.getItem(dashboardTourSeenStorageKey)).toBeNull();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("records a beat-less run's close as deferred, never as the tour", () => {
    guidedOnboardingStub.snapshot = tourSnapshot();

    renderDashboard(0);

    expect(measureRenderedAnchors()).toBe(0);
    const rendered = hooks.Tour.mock.calls.at(-1)?.[0];
    if (!rendered) {
      throw new Error("Expected the dashboard to render the Tour");
    }
    act(() => {
      rendered.onClose(TourCloseReason.Done);
    });

    expect(
      guidedOnboardingStub.transitions.map((entry) => entry.event)
    ).toEqual([
      { type: OnboardingEvent.DeferTour },
      { type: OnboardingEvent.DeferTour },
    ]);
    expect(localStorage.getItem(dashboardTourSeenStorageKey)).toBeNull();
  });
});
