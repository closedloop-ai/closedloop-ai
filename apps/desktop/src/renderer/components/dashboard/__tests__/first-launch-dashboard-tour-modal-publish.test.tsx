import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  OnboardingRestoreOutcome,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  AccountStatus,
  createInitialOnboardingState,
  KnownFlag,
  OnboardingHost,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { settingsLocalSyncPolicyReady } from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import type { InsightsTileAvailability } from "@repo/app/insights/lib/tile-availability";
import type { TileDescriptor } from "@repo/app/insights/lib/tile-catalog";
import {
  IDLE_INVITE_OUTCOME,
  UNKNOWN_ORGANIZATION_MEMBERS,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "@repo/app/onboarding/components/guided-onboarding-dialog-host";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { act, render } from "@testing-library/react";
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
  row: { tour: string };
};

const hooks = vi.hoisted(() => ({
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
vi.mock("@repo/app/compute/hooks/use-compute-targets", () => ({
  useComputeTargets: () => ({ data: undefined }),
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
  DashboardRowContent: (_props: DashboardRowContentPropsForTest) => (
    <div data-testid="dashboard-row" />
  ),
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
vi.mock("@repo/app/onboarding/hooks/use-onboarding-invite-team", () => ({
  useOnboardingInviteTeam: () => ({
    invite: vi.fn(),
    invitedEmails: [],
    outcome: IDLE_INVITE_OUTCOME,
  }),
}));
vi.mock(
  "@repo/app/onboarding/hooks/use-onboarding-organization-members",
  () => ({
    useOnboardingOrganizationMembers: () => UNKNOWN_ORGANIZATION_MEMBERS,
  })
);
vi.mock("@repo/app/shared/settings-host/use-local-sync-policy", () => ({
  useLocalSyncPolicy: () => ({
    isWriting: false,
    state: {
      projection: settingsLocalSyncPolicyReady(DataSyncLevel.Full, false),
      status: "settled",
    },
    supported: true,
    write: vi.fn(),
    writeOutcome: null,
  }),
}));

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

function allInsightsPending() {
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ isFetching: true })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({ isFetching: true })
  );
  hooks.useAgentsInsights.mockReturnValue(insightResult({ isFetching: true }));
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

function sessionsResult(dataUpdatedAt: number) {
  return {
    data: { total: 5, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    isFetching: false,
    dataUpdatedAt,
  };
}

function guestSnapshot(): GuidedOnboardingSnapshot {
  return {
    attemptId: null,
    context: {
      accountProvider: null,
      accountStatus: AccountStatus.None,
      desktopAppDownloaded: true,
      githubConnected: false,
      membership: OrganizationMembership.FirstUser,
      organizationHasSyncedSessionData: KnownFlag.Unknown,
      teamInvited: false,
      tourCompleted: false,
    },
    experienceVariant: WorkspaceExperience.V2,
    restoreOutcome: OnboardingRestoreOutcome.Absent,
    revision: 0,
    state: serializeOnboardingState({
      ...createInitialOnboardingState(),
      history: [],
      phase: OnboardingPhase.Welcome,
    }),
  };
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

describe("FirstLaunchDashboard tour arming against the real takeover host (ISS-10570)", () => {
  let rerenderPage: (runActive: boolean) => void;
  let hostFirst: boolean;

  beforeEach(() => {
    hostFirst = true;
    vi.clearAllMocks();
    vi.useFakeTimers();
    stubLocalStorage();
    setBlockingOnboardingModalOpen(false);
    authState.status = DesktopAuthStatus.SignedOut;
    resetGuidedOnboardingStub();
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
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
    allInsightsLoaded();
    hooks.useAgentSessions.mockReturnValue(sessionsResult(1));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setBlockingOnboardingModalOpen(false);
    Reflect.deleteProperty(document, "visibilityState");
  });

  function page(runActive: boolean) {
    const host = (
      <GuidedOnboardingDialogHost
        analysisStarted={true}
        brand={<span>Closedloop.ai</span>}
        dashboardActive={false}
        desktopMode={true}
        host={OnboardingHost.Desktop}
        key="host"
        onBackFallback={NOOP}
        onDashboardAvailable={NOOP}
        onOpenChange={setBlockingOnboardingModalOpen}
        run={
          runActive
            ? { isLoading: false, postTransition: NOOP, snapshot: SNAPSHOT }
            : undefined
        }
      />
    );
    const dashboard = <FirstLaunchDashboard key="dashboard" />;
    return (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsDataSourceProvider value={createInsightsSource()}>
          {hostFirst ? [host, dashboard] : [dashboard, host]}
        </InsightsDataSourceProvider>
      </FeatureFlagAdapterProvider>
    );
  }

  function renderPage(runActive: boolean) {
    const result = render(page(runActive));
    rerenderPage = (next: boolean) => result.rerender(page(next));
    return result;
  }

  function driveToSettled(runActive: boolean) {
    for (let dataUpdatedAt = 2; dataUpdatedAt <= 4; dataUpdatedAt++) {
      hooks.useAgentSessions.mockReturnValue(sessionsResult(dataUpdatedAt));
      act(() => {
        rerenderPage(runActive);
      });
    }
  }

  function driveWarmButUnarmed(): string | null {
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    allInsightsPending();
    hooks.useAgentSessions.mockReturnValue({
      ...sessionsResult(1),
      data: { total: 0, items: [] },
    });
    renderPage(false);
    return localStorage.getItem(dashboardOnboardedStorageKey);
  }

  function openTakeoverOnTheArmingCommit() {
    hooks.useAgentSessions.mockReturnValue(sessionsResult(2));
    allInsightsLoaded();
    act(() => {
      rerenderPage(true);
    });
  }

  it("does not spend the permanent latch when the host's takeover opens in the same commit that makes the page armable", () => {
    expect(driveWarmButUnarmed()).toBeNull();

    openTakeoverOnTheArmingCommit();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("does not spend the permanent latch on that same commit when the dashboard is rendered before the host", () => {
    hostFirst = false;

    expect(driveWarmButUnarmed()).toBeNull();

    openTakeoverOnTheArmingCommit();

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("does not spend the permanent latch when host and dashboard mount together under an open takeover", () => {
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    renderPage(true);
    driveToSettled(true);

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("spends the latch through the real host when no takeover is up", () => {
    localStorage.setItem(dashboardTourSeenStorageKey, "1");

    renderPage(false);
    driveToSettled(false);

    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe("1");
  });
});

const SNAPSHOT = guestSnapshot();
function NOOP() {
  return undefined;
}
