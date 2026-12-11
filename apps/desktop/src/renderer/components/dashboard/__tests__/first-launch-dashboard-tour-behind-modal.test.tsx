import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@closedloop-ai/design-system/components/ui/dialog";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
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
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { setBlockingOnboardingModalOpen } from "../../onboarding/blocking-onboarding-modal-store";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../dashboard-storage-keys";
import { FirstLaunchDashboard } from "../first-launch-dashboard";
import { resetGuidedOnboardingStub } from "./guided-onboarding-stub";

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
  DashboardLoading: ({ analyticsPct }: { analyticsPct: number }) => (
    <div data-analytics-pct={analyticsPct} data-testid="dashboard-loading" />
  ),
}));
vi.mock(
  "@repo/app/onboarding/components/dashboard-tour/dashboard-tour",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/onboarding/components/dashboard-tour/dashboard-tour")
      >();
    return {
      Tour: (props: TourProps) => {
        hooks.Tour(props);
        return <actual.Tour {...props} />;
      },
    };
  }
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

beforeEach(() => {
  authState.status = DesktopAuthStatus.SignedOut;
  resetGuidedOnboardingStub();
});

function GuidedOnboardingTakeover({ open }: { open: boolean }) {
  return (
    <Dialog open={open}>
      <DialogContent
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        showCloseButton={false}
      >
        <DialogTitle>{TAKEOVER_TITLE}</DialogTitle>
      </DialogContent>
    </Dialog>
  );
}

describe("FirstLaunchDashboard tour under the guided-onboarding takeover (ISS-10570)", () => {
  const REVEAL_DURATION_MS = 3600;
  const ARM_DELAY_MS = 650;

  let visibility: DocumentVisibilityState;
  let takeoverOpen: boolean;
  let mountGeneration: number;
  let rerenderPage: (open: boolean) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    stubLocalStorage();
    setBlockingOnboardingModalOpen(false);
    takeoverOpen = false;
    mountGeneration = 1;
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
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 400,
      bottom: 120,
      width: 400,
      height: 120,
      toJSON: () => ({}),
    });
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: false,
      unavailable: false,
    };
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
    setBlockingOnboardingModalOpen(false);
    Reflect.deleteProperty(document, "visibilityState");
  });

  function page(open: boolean) {
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsDataSourceProvider value={createInsightsSource()}>
          <GuidedOnboardingTakeover open={open} />
          <FirstLaunchDashboard key={mountGeneration} />
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    );
  }

  function setTakeover(open: boolean) {
    takeoverOpen = open;
    act(() => {
      setBlockingOnboardingModalOpen(open);
      rerenderPage(open);
    });
  }

  function renderPage() {
    const result = render(page(takeoverOpen));
    rerenderPage = (open: boolean) => result.rerender(page(open));
    currentSessionsFixture = {
      ...currentSessionsFixture,
      dataUpdatedAt: currentSessionsFixture.dataUpdatedAt + 1,
    };
    hooks.useAgentSessions.mockReturnValue(currentSessionsFixture);
    act(() => {
      rerenderPage(takeoverOpen);
    });
    return result;
  }

  function driveToSettled() {
    for (let dataUpdatedAt = 2; dataUpdatedAt <= 4; dataUpdatedAt++) {
      hooks.useAgentSessions.mockReturnValue(
        sessionsResult({ data: { total: 5, items: [] }, dataUpdatedAt })
      );
      act(() => {
        rerenderPage(takeoverOpen);
      });
    }
  }

  function driveToArmed() {
    driveToSettledWithMeasuredAnchors();
    act(() => {
      vi.advanceTimersByTime(ARM_DELAY_MS);
    });
  }

  function driveToSettledWithMeasuredAnchors() {
    act(() => {
      vi.advanceTimersByTime(REVEAL_DURATION_MS + 200);
    });
    driveToSettled();
    const anchors = document.querySelectorAll<HTMLElement>("[data-tour]");
    if (anchors.length === 0) {
      throw new Error(
        "the page rendered no [data-tour] anchors, so the run below would be empty"
      );
    }
    for (const anchor of anchors) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
  }

  function tourIsOpen(): boolean {
    return hooks.Tour.mock.calls.at(-1)?.[0].active === true;
  }

  it("starts on modal close with one parsed session while import and the Agents read are pending", () => {
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: true,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 1, items: [] } })
    );
    hooks.useAgentsInsights.mockReturnValue(insightResult());
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    for (const anchor of document.querySelectorAll<HTMLElement>(
      "[data-tour]"
    )) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
    expect(tourIsOpen()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
    setTakeover(false);
    expect(tourIsOpen()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("does not start on modal close until the headline row's reads land", () => {
    hooks.sessionSource.value = {
      ready: true,
      importInProgress: true,
      unavailable: false,
    };
    hooks.useAgentSessions.mockReturnValue(
      sessionsResult({ data: { total: 1, items: [] } })
    );
    hooks.useDeliveryInsights.mockReturnValue(insightResult());
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    for (const anchor of document.querySelectorAll<HTMLElement>(
      "[data-tour]"
    )) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
    setTakeover(false);

    expect(tourIsOpen()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    allInsightsLoaded();
    act(() => {
      rerenderPage(takeoverOpen);
    });

    expect(tourIsOpen()).toBe(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("opens immediately on exit, even after the covered dashboard remounted", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(tourIsOpen()).toBe(false);

    mountGeneration = 2;
    act(() => {
      rerenderPage(takeoverOpen);
    });
    expect(tourIsOpen()).toBe(false);

    for (const anchor of document.querySelectorAll<HTMLElement>(
      "[data-tour]"
    )) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
    setTakeover(false);
    expect(tourIsOpen()).toBe(true);
  });

  it("holds the tour through a browser handoff and opens it when the handoff settles", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();
    expect(tourIsOpen()).toBe(false);

    authState.status = DesktopAuthStatus.OpeningBrowser;
    for (const anchor of document.querySelectorAll<HTMLElement>(
      "[data-tour]"
    )) {
      stubMeasuredSize(anchor, { width: 400, height: 120 });
    }
    setTakeover(false);
    expect(tourIsOpen()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    act(() => {
      authState.status = DesktopAuthStatus.Authenticated;
      rerenderPage(takeoverOpen);
    });
    expect(tourIsOpen()).toBe(true);
  });

  it("holds the permanent first-launch latch unwritten while the takeover covers the page, and writes it once the takeover is exited", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    setTakeover(false);
    driveToArmed();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });

  it("opens on takeover exit for an install whose first-launch latch was already written", () => {
    localStorage.setItem(dashboardOnboardedStorageKey, "1");
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(tourIsOpen()).toBe(false);

    setTakeover(false);
    driveToArmed();

    expect(tourIsOpen()).toBe(true);
  });

  it("clears a completion latch set before the store was told the takeover was up", () => {
    localStorage.setItem(dashboardOnboardedStorageKey, "1");
    renderPage();

    expect(tourIsOpen()).toBe(false);

    setTakeover(true);
    setTakeover(false);
    driveToArmed();

    expect(tourIsOpen()).toBe(true);
  });

  it("opens nothing on takeover exit when that reader has already seen the tour", () => {
    localStorage.setItem(dashboardOnboardedStorageKey, "1");
    localStorage.setItem(dashboardTourSeenStorageKey, "1");
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    setTakeover(false);
    driveToArmed();

    expect(tourIsOpen()).toBe(false);
  });

  it("does not replay a tour finished on this page when a later takeover exits", () => {
    renderPage();
    driveToArmed();
    expect(tourIsOpen()).toBe(true);
    const finished = hooks.Tour.mock.calls.at(-1)?.[0];
    act(() => finished?.onClose("done"));
    expect(tourIsOpen()).toBe(false);

    setTakeover(true);
    setTakeover(false);
    driveToArmed();

    expect(tourIsOpen()).toBe(false);
  });

  it("holds the latch under the takeover for a reader whose tour is already done, and writes it on exit", () => {
    localStorage.setItem(dashboardTourSeenStorageKey, "1");
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(tourIsOpen()).toBe(false);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    setTakeover(false);
    driveToArmed();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    expect(tourIsOpen()).toBe(false);
  });

  it("supersedes its pending delay when the page is re-armed under the takeover", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToSettledWithMeasuredAnchors();

    const pendingAfterFirstArm = vi.getTimerCount();

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(vi.getTimerCount()).toBe(pendingAfterFirstArm);
  });

  it("renders no tour control while the takeover is up, and grants it focus once the takeover is exited", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(document.querySelector(`[aria-label="${SKIP_LABEL}"]`)).toBeNull();
    expect(screen.queryAllByRole("button", { name: SKIP_LABEL })).toHaveLength(
      0
    );

    setTakeover(false);

    const skipAfterExit = skipControl();
    expect(screen.queryAllByRole("button", { name: SKIP_LABEL })).toContain(
      skipAfterExit
    );
    act(() => skipAfterExit.focus());

    expect(document.activeElement).toBe(skipAfterExit);
  });

  it("opens no run under the takeover, and confines the run it opens after to a layer below the dialog layer", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    expect(tourIsOpen()).toBe(false);
    expect(takeoverOverlayClassName()).toContain(EXPECTED_DIALOG_OVERLAY_SPAN);
    setTakeover(false);

    const tourLayer =
      skipControl().parentElement?.closest<HTMLElement>("[style*='z-index']");
    if (!tourLayer) {
      throw new Error("the tour rendered outside any stacking layer");
    }

    expect(Number(tourLayer.style.zIndex)).toBe(EXPECTED_TOUR_LAYER_Z);
    expect(EXPECTED_TOUR_LAYER_Z).toBeLessThan(EXPECTED_DIALOG_LAYER_Z);
  });

  it("keeps the skip blocker hit-testable inside a layer that disables pointer events", () => {
    setBlockingOnboardingModalOpen(true);
    takeoverOpen = true;
    renderPage();
    driveToArmed();

    setTakeover(false);
    const blocker = skipControl();
    const tourLayer =
      blocker.parentElement?.closest<HTMLElement>("[style*='z-index']");

    expect(tourLayer?.className).toContain(LAYER_POINTER_EVENTS_OFF);
    expect(blocker.style.pointerEvents).toBe(CHILD_POINTER_EVENTS_ON);
  });

  it("spends the shot immediately when no takeover is covering the page", () => {
    renderPage();
    driveToArmed();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
    expect(tourIsOpen()).toBe(true);
  });
});

const TAKEOVER_TITLE = "Discover how you (and your team) build with AI.";
const SKIP_LABEL = "Skip tour";
const EXPECTED_TOUR_LAYER_Z = 40;
const EXPECTED_DIALOG_LAYER_Z = 50;
const LAYER_POINTER_EVENTS_OFF = "pointer-events-none";
const CHILD_POINTER_EVENTS_ON = "auto";

const EXPECTED_DIALOG_OVERLAY_SPAN = "inset-0";

function skipControl(): HTMLElement {
  const control = document.querySelector<HTMLElement>(
    `[aria-label="${SKIP_LABEL}"]`
  );
  if (!control) {
    throw new Error("the tour rendered no skip control");
  }
  return control;
}

function takeoverOverlayClassName(): string {
  const overlay = document.querySelector<HTMLElement>(
    "[data-slot='dialog-overlay']"
  );
  if (!overlay) {
    throw new Error("the takeover rendered no overlay");
  }
  return overlay.className;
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

type TourProps = Parameters<typeof Tour>[0];
