import {
  GitHubDataConnectionSource,
  type GitHubIntegrationStatus,
  GitHubOAuthRequiredReason,
} from "@repo/api/src/types/github";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { listSurfacePageNounsNamedIn } from "../../../shared-branches/__tests__/connect-status-page-noun-fixture";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectMessage,
} from "../../../shared-branches/desktop-github-connect-copy";
import { DesktopGitHubConnectState } from "../../branches/use-desktop-github-connect";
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
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: hooks.useApiClient,
}));
vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: hooks.useDesktopAppCoreMode,
  useDesktopLocalReadReason: hooks.useDesktopLocalReadReason,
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
    period: "30d",
    periodLabel: "Last 30 days",
    deltaLabel: "vs. prior 30 days",
  }),
}));
vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: hooks.useDesktopAuth,
}));

const CONNECT_GITHUB_RE = /connect (?:to )?github/i;
const SIGN_UP_GITHUB_RE = /sign up with github/i;
const GATED_DASHBOARD_CTA_COUNT = 3 + 3 + 1;
const GATED_EXPLANATION =
  GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation;
const READY_DASHBOARD_RE = /Last 30 days/i;
const OPENED_BANNER_RE = /Continue in the browser to connect GitHub/i;
const FAILED_BANNER_RE = /GitHub connect could not be opened/i;
const FAILED_BANNER_MESSAGE =
  desktopGitHubConnectMessage(
    DesktopGitHubConnectState.Failed,
    DesktopGitHubConnectSurface.List
  )?.message ?? "";
const STALLED_LIST_FAILED_MESSAGE =
  desktopGitHubConnectMessage(
    DesktopGitHubConnectState.Failed,
    DesktopGitHubConnectSurface.StalledList
  )?.message ?? "";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function insightResult(data: unknown) {
  return {
    isSuccess: true,
    isLoading: false,
    isError: false,
    data,
  };
}

function stubAnalyticsLoaded() {
  hooks.useDeliveryInsights.mockReturnValue(
    insightResult({ kpis: [], charts: { prTrend: { points: [] } } })
  );
  hooks.useUtilizationInsights.mockReturnValue(
    insightResult({
      kpis: [],
      charts: {
        eventActivity: { points: [] },
        activityHeatmap: { days: [], cells: [] },
      },
    })
  );
  hooks.useAgentsInsights.mockReturnValue(
    insightResult({
      kpis: [],
      charts: { modelBreakdown: [], autonomyTrend: { series: [], points: [] } },
    })
  );
  hooks.useAgentSessions.mockReturnValue({
    data: { total: 12, items: [] },
    isLoading: false,
    isSuccess: true,
    isError: false,
    dataUpdatedAt: 1,
  });
}

function installDesktopApi(
  openGitHubConnect: ReturnType<typeof vi.fn>,
  githubStatus: GitHubIntegrationStatus | null = { connected: false }
) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: {
        getInsights: vi.fn(async () => ({ charts: {}, kpis: [] })),
      },
      getApiKeyStatus: vi.fn(async () => ({ hasApiKey: false })),
      getGitHubIntegrationStatus: vi.fn(async () => githubStatus),
      getRuntimeStatus: vi.fn(async () => ({
        gatewayHealthy: false,
        isPackaged: false,
      })),
      openGitHubConnect,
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

describe("desktop Dashboard gated Connect GitHub CTA (FEA-3280)", () => {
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
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Local);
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

  it("fires the desktop connect flow (openGitHubConnect) — not a dead link — when a gated KPI card's CTA is clicked", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi(openGitHubConnect, { connected: false });

    renderDashboard();

    const ctas = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    expect(ctas).toHaveLength(GATED_DASHBOARD_CTA_COUNT);
    const cta = ctas[0];
    expect(
      screen.queryAllByRole("link", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(0);

    fireEvent.click(cta);

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith(
        expect.objectContaining({ returnTo: "/insights" })
      )
    );
  });

  it("still opens the connect flow when the GitHub status read rejects (no silent dead click)", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi(openGitHubConnect, { connected: false });
    (
      window.desktopApi.getGitHubIntegrationStatus as ReturnType<typeof vi.fn>
    ).mockRejectedValue(new Error("GitHub status unavailable"));

    renderDashboard();

    const [cta] = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    fireEvent.click(cta);

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith({ returnTo: "/insights" })
    );
    expect(await screen.findByText(OPENED_BANNER_RE)).toBeTruthy();
  });

  it("never opens the App-installation flow, even with no App installation", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi(openGitHubConnect, {
      connected: false,
      githubDataConnection: {
        connected: false,
        sources: [],
        oauthRequiredReasons: [GitHubOAuthRequiredReason.NoAppInstallation],
      },
    });

    renderDashboard();

    const [installCta] = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    fireEvent.click(installCta);

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith({ returnTo: "/insights" })
    );
  });

  it("surfaces a visible Failed banner (not a silent no-op) when the connect IPC returns not-ok", async () => {
    const openGitHubConnect = vi.fn(async () => ({
      ok: false as const,
      reason: "open_failed" as const,
    }));
    installDesktopApi(openGitHubConnect, { connected: false });

    renderDashboard();

    const [cta] = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    fireEvent.click(cta);

    await waitFor(() => expect(openGitHubConnect).toHaveBeenCalled());
    expect(await screen.findByText(FAILED_BANNER_RE)).toBeTruthy();
  });

  it("renders the whole populated-list sentence, naming no page", async () => {
    const openGitHubConnect = vi.fn(async () => ({
      ok: false as const,
      reason: "open_failed" as const,
    }));
    installDesktopApi(openGitHubConnect, { connected: false });

    renderDashboard();

    const [cta] = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    fireEvent.click(cta);

    await waitFor(() => expect(openGitHubConnect).toHaveBeenCalled());
    expect(FAILED_BANNER_MESSAGE.trim().length).toBeGreaterThan(0);
    const rendered =
      (await screen.findByText(FAILED_BANNER_MESSAGE)).textContent ?? "";

    expect(rendered).toContain(FAILED_BANNER_MESSAGE);
    expect(listSurfacePageNounsNamedIn(rendered)).toEqual([]);
    expect(STALLED_LIST_FAILED_MESSAGE).not.toBe(FAILED_BANNER_MESSAGE);
    expect(screen.queryByText(STALLED_LIST_FAILED_MESSAGE)).toBeNull();
  });
});

describe("GitHub auth branching on the desktop Dashboard (ISS-5489 FR-5)", () => {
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
      state: { status: DesktopAuthStatus.Authenticated },
    });
    hooks.useApiClient.mockReturnValue({ get: vi.fn() });
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Local);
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

  it("drops every Connect GitHub affordance once the grant makes GitHub connected", async () => {
    installDesktopApi(
      vi.fn(async () => ({ ok: true })),
      {
        connected: false,
        githubDataConnection: {
          connected: true,
          oauthRequiredReasons: [],
          sources: [GitHubDataConnectionSource.UserOAuth],
        },
      }
    );

    renderDashboard();

    await screen.findByText(READY_DASHBOARD_RE);

    expect(
      screen.queryAllByRole("button", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(0);
    expect(
      screen.queryAllByRole("link", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(0);
    expect(screen.queryByText(GATED_EXPLANATION, { exact: false })).toBeNull();
  });

  it("is gated by the connection, not by the harness — the same mount shows it disconnected", async () => {
    installDesktopApi(
      vi.fn(async () => ({ ok: true })),
      { connected: false }
    );

    renderDashboard();

    await screen.findByText(READY_DASHBOARD_RE);
    expect(
      await screen.findAllByRole("button", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(GATED_DASHBOARD_CTA_COUNT);
  });
});

describe("gated Connect GitHub CTA under guest mode (PLN-1600 Step E)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
      cancelSignIn: vi.fn(async () => undefined),
      state: { status: DesktopAuthStatus.SignedOut },
    });
    hooks.useApiClient.mockReturnValue({ get: vi.fn() });
    hooks.useDesktopAppCoreMode.mockReturnValue(DesktopAppCoreMode.Local);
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

  it("still renders and fires the connect flow for a signed-out guest", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi(openGitHubConnect, { connected: false });

    renderDashboard();

    const ctas = await screen.findAllByRole("button", {
      name: CONNECT_GITHUB_RE,
    });
    expect(ctas).toHaveLength(GATED_DASHBOARD_CTA_COUNT);
    const cta = ctas[0];
    expect(
      screen.queryAllByRole("link", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(0);
    expect(
      screen.queryAllByRole("button", { name: SIGN_UP_GITHUB_RE })
    ).toHaveLength(0);

    fireEvent.click(cta);

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith(
        expect.objectContaining({ returnTo: "/insights" })
      )
    );
    expect(
      hooks.useDesktopAuth.mock.results[0]?.value.beginSignIn
    ).toHaveBeenCalledWith(undefined, undefined, undefined, {
      confirmAccount: true,
    });
  });

  it("does not let the guest sign-up chrome displace the connect affordance", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi(openGitHubConnect, { connected: false });

    renderDashboard();

    expect(
      await screen.findAllByRole("button", { name: CONNECT_GITHUB_RE })
    ).toHaveLength(GATED_DASHBOARD_CTA_COUNT);
    expect(
      screen.queryAllByRole("button", { name: SIGN_UP_GITHUB_RE })
    ).toHaveLength(0);
  });
});
