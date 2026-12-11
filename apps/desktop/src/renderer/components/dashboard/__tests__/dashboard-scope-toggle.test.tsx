import { InsightsScope } from "@closedloop-ai/loops-api/insights";
import { DASHBOARD_SCOPE_LABEL } from "@repo/app/insights/components/overview/dashboard-scope-copy";
import { DATE_RANGE_FILTER_ARIA_LABEL } from "@repo/app/shared/components/date-range-filter-labels";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { DashboardPage } from "../DashboardPage";

const hooks = vi.hoisted(() => ({
  useAgentSessions: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  useDesktopAuth: vi.fn(),
  useApiClient: vi.fn(),
  useDesktopAppCoreMode: vi.fn(),
  useDesktopLocalReadReason: vi.fn(),
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/app/agents/hooks/use-agent-sessions")
    >();
  return { ...actual, useAgentSessions: hooks.useAgentSessions };
});
vi.mock("../dashboard-state", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../dashboard-state")>()),
  useDashboardSessionSource: () => ({
    ready: true,
    importInProgress: false,
    unavailable: false,
  }),
  useSessionsCountFresh: () => true,
}));
vi.mock("@repo/app/insights/hooks/use-insights", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@repo/app/insights/hooks/use-insights")
    >();
  return {
    ...actual,
    useDeliveryInsights: hooks.useDeliveryInsights,
    useUtilizationInsights: hooks.useUtilizationInsights,
    useAgentsInsights: hooks.useAgentsInsights,
  };
});
vi.mock("@repo/app/insights/hooks/use-dashboard-range", () => ({
  useDashboardRange: () => ({
    dateRange: "30d",
    setDateRange: vi.fn(),
    period: "30",
    periodLabel: "Last 30 days",
    deltaLabel: "vs. prior 30 days",
  }),
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: hooks.useDesktopAuth,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: hooks.useApiClient,
}));
vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: hooks.useDesktopAppCoreMode,
  useDesktopLocalReadReason: hooks.useDesktopLocalReadReason,
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function scopeArgsFor(mock: ReturnType<typeof vi.fn>): InsightsScope[] {
  return mock.mock.calls.map((call) => call[1] as InsightsScope);
}

describe("desktop Dashboard scope toggle (PLN-1138 Phase 3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hooks.useDesktopLocalReadReason.mockReturnValue(undefined);
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
    hooks.useDesktopAuth.mockReturnValue({
      beginSignIn: vi.fn(async () => ({ ok: true })),
      state: { status: "authenticated" },
    });
    hooks.useApiClient.mockReturnValue({ get: vi.fn() });
    installDesktopApi();
    stubAnalyticsLoaded();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("Cloud mode shows a me/org toggle and switching to Organization reads org insights", async () => {
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderDashboard();

    const orgToggle = await screen.findByText("Organization");
    expect(scopeArgsFor(hooks.useDeliveryInsights)).toContain(InsightsScope.Me);
    expect(scopeArgsFor(hooks.useDeliveryInsights)).not.toContain(
      InsightsScope.Org
    );

    fireEvent.click(orgToggle);

    await waitFor(() =>
      expect(scopeArgsFor(hooks.useDeliveryInsights)).toContain(
        InsightsScope.Org
      )
    );
    expect(scopeArgsFor(hooks.useUtilizationInsights)).toContain(
      InsightsScope.Org
    );
    expect(scopeArgsFor(hooks.useAgentsInsights)).toContain(InsightsScope.Org);
  });

  it("Local mode shows no scope toggle and reads only personal insights", async () => {
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Local);

    renderDashboard();

    await screen.findByRole("radiogroup", {
      name: DATE_RANGE_FILTER_ARIA_LABEL,
    });
    expect(
      screen.queryByRole("radiogroup", { name: DASHBOARD_SCOPE_LABEL })
    ).toBeNull();
    expect(scopeArgsFor(hooks.useDeliveryInsights)).not.toContain(
      InsightsScope.Org
    );
    expect(scopeArgsFor(hooks.useDeliveryInsights)).toContain(InsightsScope.Me);
  });
});

function insightResult(data: unknown) {
  return { isSuccess: true, isLoading: false, isError: false, data };
}

function stubAnalyticsLoaded() {
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ kpis: [], charts: { prTrend: { points: [] } } })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({ kpis: [], charts: { eventActivity: { points: [] } } })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({ kpis: [], charts: { modelBreakdown: [] } })
  );
  hooks.useAgentSessions.mockReturnValue({
    data: { total: 12, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    dataUpdatedAt: 1,
  });
}

function installDesktopApi() {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: {
        getInsights: vi.fn(async () => ({ charts: {}, kpis: [] })),
      },
      getGitHubIntegrationStatus: vi.fn(async () => ({ connected: true })),
      openGitHubConnect: vi.fn(async () => ({ ok: true })),
    },
  });
}

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const memory = createMemoryNavigation({ initialPath: "/dashboard" });
  return render(
    <QueryClientProvider client={queryClient}>
      <NavigationProvider adapter={memory.adapter}>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <DashboardPage />
        </FeatureFlagAdapterProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
}
