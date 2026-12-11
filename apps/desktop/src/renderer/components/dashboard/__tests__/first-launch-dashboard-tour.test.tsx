import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import type { InsightsTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import { stubMeasuredSize } from "@repo/app/onboarding/components/dashboard-tour/__tests__/dashboard-tour.test-helpers";
import type { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import {
  publishRecordingGuestRun,
  type RecordingGuestRun,
} from "../../onboarding/__tests__/published-guest-run-fixture";
import { tourCompleteLabel } from "../../onboarding/use-guest-onboarding";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../dashboard-storage-keys";
import { FirstLaunchDashboard } from "../first-launch-dashboard";
import { resetGuidedOnboardingStub } from "./guided-onboarding-stub";

const _REFRESHING_RE = /refreshing/i;

type DashboardRowContentPropsForTest = {
  getTileAvailability?: (tile: TileDescriptor) => InsightsTileAvailability;
  githubConnect?: GitHubConnectTarget;
  modelSeries?: unknown;
  modelTokenSeries?: unknown;
  frustrationSeries?: unknown;
  row: { tour: string };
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
    insightResult({ isSuccess: true, data: { kpis: [], charts: {} } })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({
      isSuccess: true,
      data: { kpis: [], charts: { activityHeatmap: { days: [], cells: [] } } },
    })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({
      isSuccess: true,
      data: {
        kpis: [],
        charts: {
          modelBreakdown: [],
          autonomyTrend: { series: [], points: [] },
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
  resetGuidedOnboardingStub();
});

describe("FirstLaunchDashboard first-launch tour arming (FEA-2737)", () => {
  let visibility: DocumentVisibilityState;
  let laidOut: boolean;
  const REVEAL_DURATION_MS = 3600;

  function preferReducedMotion(reduced: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: reduced,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
  }

  function preferReducedMotionLive(reduced: boolean): (next: boolean) => void {
    let matches = reduced;
    const listeners = new Set<() => void>();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return matches;
        },
        addEventListener: (_event: string, listener: () => void) =>
          listeners.add(listener),
        removeEventListener: (_event: string, listener: () => void) =>
          listeners.delete(listener),
      }))
    );
    return (next: boolean) => {
      matches = next;
      for (const listener of listeners) {
        listener();
      }
    };
  }

  function driveToSettled(rerender: (ui: ReactElement) => void) {
    for (let dataUpdatedAt = 2; dataUpdatedAt <= 4; dataUpdatedAt++) {
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 5, items: [] }, dataUpdatedAt })
      );
      act(() => {
        rerender(<FirstLaunchDashboard />);
      });
    }
  }

  function driveToArmable(rerender: (ui: ReactElement) => void) {
    act(() => {
      vi.advanceTimersByTime(REVEAL_DURATION_MS + 200);
    });
    driveToSettled(rerender);
  }

  function measureRenderedAnchors(): number {
    const anchors = document.querySelectorAll<HTMLElement>("[data-tour]");
    for (const anchor of anchors) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
    return anchors.length;
  }

  function stepKeys(props: TourProps | undefined): string[] {
    return (props?.resolveSteps() ?? []).map((step) => step.sel);
  }

  const ENROLLED_STEP_KEYS = [
    "stats",
    "impact",
    "activity",
    "sessions",
    "models",
    "prs",
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    stubLocalStorage();
    preferReducedMotion(false);
    laidOut = true;
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
      () => (laidOut ? document.body : null)
    );
    visibility = "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 5, items: [] } })
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("defers arming (and the onboarded flag) while the window is hidden, then arms once it is foregrounded", () => {
    visibility = "hidden";

    const { rerender } = renderDashboard();
    driveToArmable(rerender);

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
    const tourCallsWhileHidden = hooks.Tour.mock.calls;
    expect(
      tourCallsWhileHidden.every(([props]) => props.active === false)
    ).toBe(true);

    act(() => {
      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      vi.advanceTimersByTime(650);
    });

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    const lastTourCall = hooks.Tour.mock.calls.at(-1);
    expect(lastTourCall?.[0].active).toBe(true);
  });

  it("arms immediately and persists the onboarded flag when on screen at settle", () => {
    visibility = "visible";

    const { rerender } = renderDashboard();
    driveToArmable(rerender);
    act(() => {
      vi.advanceTimersByTime(650);
    });

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    const lastTourCall = hooks.Tour.mock.calls.at(-1);
    expect(lastTourCall?.[0].active).toBe(true);
  });

  it("arms the tour on a reduced-motion first launch with no reveal scan to wait on", () => {
    visibility = "visible";
    preferReducedMotion(true);

    const { rerender } = renderDashboard();
    driveToSettled(rerender);
    act(() => {
      vi.advanceTimersByTime(650);
    });

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    expect(hooks.Tour.mock.calls.at(-1)?.[0].active).toBe(true);
  });

  it("opens immediately with available rows even when the reveal has not run", () => {
    visibility = "visible";
    preferReducedMotion(false);
    renderDashboard();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    expect(hooks.Tour.mock.calls.at(-1)?.[0].active).toBe(true);
  });

  it("keeps the opened tour when reduced motion changes", () => {
    visibility = "visible";
    const setReducedMotion = preferReducedMotionLive(false);
    renderDashboard();
    expect(hooks.Tour.mock.calls.at(-1)?.[0].active).toBe(true);
    act(() => setReducedMotion(true));
    expect(hooks.Tour.mock.calls.at(-1)?.[0].active).toBe(true);
  });

  it("defers arming while the tour button is not laid out, even with a visible window", () => {
    visibility = "visible";
    laidOut = false;

    const { rerender } = renderDashboard();
    driveToArmable(rerender);
    act(() => {
      vi.advanceTimersByTime(650);
    });

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
    expect(
      hooks.Tour.mock.calls.every(([props]) => props.active === false)
    ).toBe(true);
  });

  it("keeps the staggered reveal for a first-launch reader with no tour standing", () => {
    visibility = "visible";
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    const { rerender } = renderDashboard();

    act(() => {
      vi.advanceTimersByTime(REVEAL_DURATION_MS / 4);
    });
    expect(document.querySelector('[data-tour="stats"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="distribution"]')).toBeNull();

    driveToArmable(rerender);
    expect(document.querySelector('[data-tour="distribution"]')).not.toBeNull();
  });

  it("does not re-open the tour once it has already been seen", () => {
    visibility = "visible";
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    const { rerender } = renderDashboard();
    driveToArmable(rerender);
    act(() => {
      vi.advanceTimersByTime(650);
    });

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    expect(
      hooks.Tour.mock.calls.every(([props]) => props.active === false)
    ).toBe(true);
  });

  describe("the step list the page hands the engine (ISS-8351)", () => {
    function openTour() {
      const { rerender } = renderDashboard();
      driveToArmable(rerender);
      measureRenderedAnchors();
      act(() => {
        vi.advanceTimersByTime(650);
      });
      return hooks.Tour.mock.calls.at(-1)?.[0];
    }

    it("opens on the six canonical beats", () => {
      visibility = "visible";

      const opened = openTour();

      expect(opened?.active).toBe(true);
      expect(stepKeys(opened)).toEqual(ENROLLED_STEP_KEYS);
    });

    it("keeps the guest account hand-off", () => {
      visibility = "visible";
      guestRun = publishRecordingGuestRun();

      const opened = openTour();

      expect(opened?.active).toBe(true);
      expect(opened?.completeLabel).toBe(tourCompleteLabel(true));
    });
  });

  describe("the tour waits for each beat's data (ISS-12110)", () => {
    function agentsPending() {
      hooks.useAgentsInsights.mockReturnValue(insightResult());
    }

    function lastTourProps(): TourProps | undefined {
      return hooks.Tour.mock.calls.at(-1)?.[0];
    }

    function renderedRowTours(): string[] {
      return hooks.DashboardRowContent.mock.calls.map(
        ([props]) => props.row.tour
      );
    }

    it("does not open while the headline row's reads are pending, and opens once they land", () => {
      visibility = "visible";
      hooks.useDeliveryInsights.mockReturnValue(insightResult());

      const { rerender } = renderDashboard();

      expect(
        document.querySelector(`[data-tour="${DashboardTourAnchor.Stats}"]`)
      ).not.toBeNull();
      expect(
        hooks.Tour.mock.calls.every(([props]) => props.active === false)
      ).toBe(true);
      expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

      allInsightsLoaded();
      act(() => {
        rerender(<FirstLaunchDashboard />);
      });

      expect(lastTourProps()?.active).toBe(true);
      expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    });

    it("opens on the headline row while the Agents read is pending, holding the beats that read it", () => {
      visibility = "visible";
      agentsPending();

      const { rerender } = renderDashboard();
      const opened = lastTourProps();

      expect(opened?.active).toBe(true);
      const readiness = (props: TourProps | undefined) =>
        CANONICAL_BEATS.map((anchor) => props?.isStepReady?.(anchor));
      expect(readiness(opened)).toEqual([true, false, true, true, false, true]);

      allInsightsLoaded();
      act(() => {
        rerender(<FirstLaunchDashboard />);
      });

      expect(readiness(lastTourProps())).toEqual(
        CANONICAL_BEATS.map(() => true)
      );
    });

    it("draws a loading row's skeleton inside its anchor, then the row once its read lands", () => {
      visibility = "visible";
      agentsPending();

      const { rerender } = renderDashboard();

      expect(
        document.querySelector(`[data-tour="${DashboardTourAnchor.Models}"]`)
      ).not.toBeNull();
      expect(renderedRowTours()).toContain(DashboardTourAnchor.Stats);
      expect(renderedRowTours()).not.toContain(DashboardTourAnchor.Models);

      allInsightsLoaded();
      hooks.DashboardRowContent.mockClear();
      act(() => {
        rerender(<FirstLaunchDashboard />);
      });

      expect(renderedRowTours()).toContain(DashboardTourAnchor.Models);
    });
  });
});

let guestRun: RecordingGuestRun | null = null;

afterEach(() => {
  guestRun?.withdraw();
  guestRun = null;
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

const CANONICAL_BEATS = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Prs,
] as const;
