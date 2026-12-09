import { BranchKpiState } from "@repo/api/src/types/branch";
import {
  GitHubDataConnectionSource,
  GitHubInstallationStatus,
  type GitHubIntegrationStatus,
  GitHubOAuthRequiredReason,
} from "@repo/api/src/types/github";
import {
  InsightsGitHubProvenanceState,
  InsightsScope,
  InsightsSection,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { useInsightsDataSource } from "@repo/app/insights/data/insights-data-source";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { DesktopInsightsProvider } from "../desktop-insights-provider";

const {
  useDesktopAuthMock,
  useDesktopAppCoreModeMock,
  useApiClientMock,
  apiGetMock,
  getInsightsMock,
  useFeatureFlagEnabledOptionalMock,
} = vi.hoisted(() => ({
  useDesktopAuthMock: vi.fn(),
  useDesktopAppCoreModeMock: vi.fn(),
  useApiClientMock: vi.fn(),
  apiGetMock: vi.fn(async () => ({ charts: {}, kpis: [] })),
  getInsightsMock: vi.fn(async () => ({ charts: {}, kpis: [] })),
  useFeatureFlagEnabledOptionalMock: vi.fn(
    () => undefined as boolean | undefined
  ),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: useFeatureFlagEnabledOptionalMock,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: useDesktopAppCoreModeMock,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: useApiClientMock,
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

describe("DesktopInsightsProvider source selection (PLN-1138 Phase 3)", () => {
  afterEach(resetMocks);

  it("authenticated + online (Cloud mode) exposes me and org", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<ScopesProbe />);

    expect(await screen.findByText("scopes:me,org")).toBeTruthy();
  });

  it("Cloud mode reads own-data (me scope) from the cloud, not local SQLite (PRD-461 D3)", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<InvokeReadsProbe scope={InsightsScope.Me} />);

    await waitFor(() =>
      expect(apiGetMock).toHaveBeenCalledWith(
        expect.stringContaining("/insights/delivery?period=30&scope=me")
      )
    );
    expect(apiGetMock).toHaveBeenCalledWith(
      expect.stringContaining("/insights/utilization?period=30&scope=me")
    );
    expect(apiGetMock).toHaveBeenCalledWith(
      expect.stringContaining("/insights/agents?period=30&scope=me")
    );
    expect(getInsightsMock).not.toHaveBeenCalledWith(
      InsightsSection.Delivery,
      "30",
      InsightsScope.Me
    );
  });

  it("Cloud mode (me scope) uses the cloud Event Activity heatmap when the cloud slice is populated (FEA-3684)", async () => {
    const cloudHeatmap = {
      days: ["2026-07-01", "2026-07-02"],
      cells: [
        { day: "2026-07-01", hour: 9, human: 3, agent: 5 },
        { day: "2026-07-02", hour: 14, human: 1, agent: 8 },
      ],
    };
    apiGetMock.mockResolvedValue({
      kpis: [],
      charts: { activityHeatmap: cloudHeatmap },
    });
    getInsightsMock.mockResolvedValue({
      kpis: [],
      charts: {
        activityHeatmap: {
          days: ["2026-07-01"],
          cells: [{ day: "2026-07-01", hour: 3, human: 99, agent: 99 }],
        },
      },
    });
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<UtilizationHeatmapProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("heatmap-cells:2")).toBeTruthy();
    expect(getInsightsMock).not.toHaveBeenCalled();
  });

  it("Cloud mode (me scope) falls back to the local Event Activity heatmap when the cloud slice is absent (deploy-window/legacy regression, FEA-3684)", async () => {
    apiGetMock.mockResolvedValue({ kpis: [], charts: {} });
    const localHeatmap = {
      days: ["2026-07-01", "2026-07-02"],
      cells: [
        { day: "2026-07-01", hour: 9, human: 3, agent: 5 },
        { day: "2026-07-02", hour: 14, human: 1, agent: 8 },
        { day: "2026-07-02", hour: 15, human: 0, agent: 2 },
      ],
    };
    getInsightsMock.mockResolvedValueOnce({
      kpis: [],
      charts: { activityHeatmap: localHeatmap },
    });
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<UtilizationHeatmapProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("heatmap-cells:3")).toBeTruthy();
    await waitFor(() =>
      expect(getInsightsMock).toHaveBeenCalledWith(
        InsightsSection.Utilization,
        "30",
        InsightsScope.Me
      )
    );
  });

  it("Cloud mode (me scope) overlays the local Autonomy Trend onto the cloud Agents response", async () => {
    const localAutonomy = {
      series: [{ key: "autonomy", label: "Autonomy" }],
      points: [{ date: "2026-07-01", values: { autonomy: 42 } }],
    };
    getInsightsMock.mockResolvedValueOnce({
      kpis: [],
      charts: { autonomyTrend: localAutonomy },
    });
    apiGetMock.mockResolvedValue({ kpis: [], charts: {} });
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<AgentsAutonomyProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("autonomy-points:1")).toBeTruthy();
    await waitFor(() =>
      expect(getInsightsMock).toHaveBeenCalledWith(
        InsightsSection.Agents,
        "30",
        InsightsScope.Me
      )
    );
  });

  it("declares a signed-out connect CTA as a sign-up", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(
      authState({ state: { status: DesktopAuthStatus.SignedOut } })
    );
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`action:${GitHubConnectAction.SignUp}`)
    ).toBeTruthy();
  });

  it("declares a signed-in connect CTA as a connect", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`action:${GitHubConnectAction.Connect}`)
    ).toBeTruthy();
  });

  it("declares a revoked grant a reconnect, from the status it gated on", async () => {
    installDesktopApi({
      githubIntegrationStatus: {
        connected: false,
        githubDataConnection: {
          connected: false,
          sources: [],
          oauthRequiredReasons: [GitHubOAuthRequiredReason.CredentialRevoked],
        },
      },
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`action:${GitHubConnectAction.Reconnect}`)
    ).toBeTruthy();
  });

  it("signed out / offline (Local mode) exposes only me and reads the local database", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(
      authState({ state: { status: DesktopAuthStatus.SignedOut } })
    );
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<InvokeReadsProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("scopes:me")).toBeTruthy();
    await waitFor(() =>
      expect(getInsightsMock).toHaveBeenCalledWith(
        InsightsSection.Delivery,
        "30",
        InsightsScope.Me
      )
    );
    expect(getInsightsMock).toHaveBeenCalledWith(
      InsightsSection.Utilization,
      "30",
      InsightsScope.Me
    );
    expect(getInsightsMock).toHaveBeenCalledWith(
      InsightsSection.Agents,
      "30",
      InsightsScope.Me
    );
    expect(apiGetMock).not.toHaveBeenCalled();
  });
});

describe("DesktopInsightsProvider tile availability — Local mode", () => {
  afterEach(resetMocks);

  it("marks local GitHub tiles available when the desktop data connection is connected", async () => {
    installDesktopApi({
      githubIntegrationStatus: {
        connected: false,
        githubDataConnection: {
          connected: true,
          oauthRequiredReasons: [],
          sources: [GitHubDataConnectionSource.UserOAuth],
        },
      },
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });

  it("falls back to legacy connected status when the data-connection field is omitted", async () => {
    installDesktopApi({
      githubIntegrationStatus: legacyConnectedGitHubStatus(),
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });

  it("keeps local GitHub tiles gated while the initial desktop status is pending", () => {
    installDesktopApi({
      getGitHubIntegrationStatus: vi.fn(
        () => new Promise<GitHubIntegrationStatus | null>(() => {})
      ),
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(screen.getByText(`local:${BranchKpiState.Gated}`)).toBeTruthy();
  });

  it("refreshes local GitHub tile gating after browser connect focus without remounting", async () => {
    let githubIntegrationStatus: GitHubIntegrationStatus | null = null;
    const getGitHubIntegrationStatus = vi.fn(
      async () => githubIntegrationStatus
    );
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi({ getGitHubIntegrationStatus, openGitHubConnect });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Gated}`)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "connect" }));

    await waitFor(() => expect(openGitHubConnect).toHaveBeenCalledTimes(1));

    githubIntegrationStatus = legacyConnectedGitHubStatus();
    globalThis.dispatchEvent(new Event("focus"));

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });

  it("preserves the last known connected state when a focus refresh cannot load status", async () => {
    let githubIntegrationStatus: GitHubIntegrationStatus | null =
      legacyConnectedGitHubStatus();
    const getGitHubIntegrationStatus = vi.fn(
      async () => githubIntegrationStatus
    );
    installDesktopApi({ getGitHubIntegrationStatus });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();

    const callsBeforeFocus = getGitHubIntegrationStatus.mock.calls.length;
    githubIntegrationStatus = null;
    globalThis.dispatchEvent(new Event("focus"));

    await waitFor(() =>
      expect(getGitHubIntegrationStatus.mock.calls.length).toBeGreaterThan(
        callsBeforeFocus
      )
    );
    expect(screen.getByText(`local:${BranchKpiState.Available}`)).toBeTruthy();
  });

  it("ignores a stale disconnected refresh that resolves after a newer connected refresh", async () => {
    const staleDisconnectedStatus = createDeferredGitHubStatus();
    const connectedStatus = createDeferredGitHubStatus();
    const getGitHubIntegrationStatus = vi
      .fn<() => Promise<GitHubIntegrationStatus | null>>()
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(staleDisconnectedStatus.promise)
      .mockReturnValueOnce(connectedStatus.promise);
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi({ getGitHubIntegrationStatus, openGitHubConnect });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<TileProbe />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Gated}`)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "connect" }));

    await waitFor(() =>
      expect(getGitHubIntegrationStatus).toHaveBeenCalledTimes(2)
    );

    globalThis.dispatchEvent(new Event("focus"));

    await waitFor(() =>
      expect(getGitHubIntegrationStatus).toHaveBeenCalledTimes(3)
    );

    connectedStatus.resolve(legacyConnectedGitHubStatus());

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();

    staleDisconnectedStatus.resolve({ connected: false });
    await staleDisconnectedStatus.promise;

    expect(screen.getByText(`local:${BranchKpiState.Available}`)).toBeTruthy();
  });
});

describe("DesktopInsightsProvider tile availability — Cloud mode", () => {
  afterEach(resetMocks);

  it("marks org GitHub tiles available only when active provenance proves the payload", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe withPayloadAvailability withProvenance />);

    expect(
      await screen.findByText(`org:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });

  it("lets explicit disconnected status override stale active org payload provenance", async () => {
    installDesktopApi({ githubIntegrationStatus: { connected: false } });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe withPayloadAvailability withProvenance />);

    expect(await screen.findByText(`org:${BranchKpiState.Gated}`)).toBeTruthy();
  });

  it("keeps org GitHub tiles gated when payload proof lacks active provenance", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe withPayloadAvailability />);

    expect(await screen.findByText(`org:${BranchKpiState.Gated}`)).toBeTruthy();
  });

  it("marks me GitHub tiles available from the cloud payload even when the local GitHub App is disconnected (FEA-3721)", async () => {
    installDesktopApi({ githubIntegrationStatus: { connected: false } });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe withMePayloadAvailability />);

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });
});

describe("DesktopInsightsProvider merged-PR chart availability — Cloud mode (ISS-8424)", () => {
  afterEach(resetMocks);

  it("believes a cloud payload that reports a merged-PR chart unavailable", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(
      <ChartTileProbe state={InsightsTileAvailabilityState.Unavailable} />
    );

    expect(
      await screen.findByText(`chart:${BranchKpiState.Unavailable}`)
    ).toBeTruthy();
  });

  it("leaves the same chart available when the payload reports it available", async () => {
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(
      <ChartTileProbe state={InsightsTileAvailabilityState.Available} />
    );

    expect(
      await screen.findByText(`chart:${BranchKpiState.Available}`)
    ).toBeTruthy();
  });
});

describe("DesktopInsightsProvider GitHub connect", () => {
  afterEach(resetMocks);

  it("invalidates insights when a focus refresh changes GitHub connection state", async () => {
    let githubIntegrationStatus: GitHubIntegrationStatus | null = {
      connected: false,
    };
    const getGitHubIntegrationStatus = vi.fn(
      async () => githubIntegrationStatus
    );
    installDesktopApi({ getGitHubIntegrationStatus });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);
    const queryClient = createQueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    renderWithProvider(<TileProbe />, queryClient);

    expect(
      await screen.findByText(`local:${BranchKpiState.Gated}`)
    ).toBeTruthy();

    invalidateQueries.mockClear();
    githubIntegrationStatus = legacyConnectedGitHubStatus();
    globalThis.dispatchEvent(new Event("focus"));

    expect(
      await screen.findByText(`local:${BranchKpiState.Available}`)
    ).toBeTruthy();
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["github"],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["insights"],
    });
  });

  it("signs in before opening GitHub connect and invalidates provider queries on success", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    const beginSignIn = vi.fn(async () => ({ ok: true }));
    installDesktopApi({ openGitHubConnect });
    useDesktopAuthMock.mockReturnValue(
      authState({ state: { status: DesktopAuthStatus.SignedOut }, beginSignIn })
    );
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);
    const queryClient = createQueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    renderWithProvider(<TileProbe />, queryClient);

    fireEvent.click(await screen.findByRole("button", { name: "connect" }));

    await waitFor(() => expect(beginSignIn).toHaveBeenCalledTimes(1));
    expect(openGitHubConnect).toHaveBeenCalledWith({
      returnTo: "/insights",
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["github"],
    });
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["insights"],
    });
  });

  it("does not invalidate provider queries when the connect IPC call rejects", async () => {
    const openGitHubConnect = vi.fn(() =>
      Promise.reject(new Error("GitHub connect unavailable"))
    );
    installDesktopApi({ openGitHubConnect });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);
    const queryClient = createQueryClient();
    const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries");

    renderWithProvider(<TileProbe />, queryClient);

    fireEvent.click(await screen.findByRole("button", { name: "connect" }));

    await waitFor(() => expect(openGitHubConnect).toHaveBeenCalledTimes(1));
    invalidateQueries.mockClear();
    await waitFor(() => {
      expect(invalidateQueries).not.toHaveBeenCalled();
    });
  });

  it("opens a personal authorize — never the App install — for a fresh org without an App installation", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi({
      githubIntegrationStatus: {
        connected: false,
        githubDataConnection: {
          connected: false,
          sources: [],
          oauthRequiredReasons: [
            GitHubOAuthRequiredReason.NoAppInstallation,
            GitHubOAuthRequiredReason.NoUserGrant,
          ],
        },
      },
      openGitHubConnect,
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe />);

    fireEvent.click(await screen.findByRole("button", { name: "connect" }));

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith({
        returnTo: "/insights",
      })
    );
  });

  it("uses standard GitHub authorize for user-grant recovery states", async () => {
    const openGitHubConnect = vi.fn(async () => ({ ok: true }));
    installDesktopApi({
      githubIntegrationStatus: {
        connected: false,
        githubDataConnection: {
          connected: false,
          sources: [],
          oauthRequiredReasons: [
            GitHubOAuthRequiredReason.NoAppInstallation,
            GitHubOAuthRequiredReason.CredentialRevoked,
          ],
        },
      },
      openGitHubConnect,
    });
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<TileProbe />);

    fireEvent.click(await screen.findByRole("button", { name: "connect" }));

    await waitFor(() =>
      expect(openGitHubConnect).toHaveBeenCalledWith({
        returnTo: "/insights",
      })
    );
  });
});

function resetMocks() {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useDesktopAuthMock.mockReset();
  useDesktopAppCoreModeMock.mockReset();
  useApiClientMock.mockReset();
  useApiClientMock.mockReturnValue({ get: apiGetMock });
  useFeatureFlagEnabledOptionalMock.mockReset();
  useFeatureFlagEnabledOptionalMock.mockReturnValue(undefined);
  apiGetMock.mockClear();
  getInsightsMock.mockClear();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
}

function ScopesProbe() {
  const source = useInsightsDataSource();
  return <div>scopes:{source.availableScopes.join(",")}</div>;
}

function InvokeReadsProbe({ scope }: { scope: InsightsScope }) {
  const source = useInsightsDataSource();
  useEffect(() => {
    Promise.all([
      source.getDelivery("30", scope),
      source.getUtilization("30", scope),
      source.getAgents("30", scope),
    ]).catch(() => undefined);
  }, [source, scope]);
  return <div>scopes:{source.availableScopes.join(",")}</div>;
}

function UtilizationHeatmapProbe({ scope }: { scope: InsightsScope }) {
  const source = useInsightsDataSource();
  const [cellCount, setCellCount] = useState<number | null>(null);
  useEffect(() => {
    source
      .getUtilization("30", scope)
      .then((response) =>
        setCellCount(response.charts.activityHeatmap?.cells.length ?? 0)
      )
      .catch(() => setCellCount(-1));
  }, [source, scope]);
  return <div>heatmap-cells:{cellCount === null ? "pending" : cellCount}</div>;
}

function AgentsAutonomyProbe({ scope }: { scope: InsightsScope }) {
  const source = useInsightsDataSource();
  const [pointCount, setPointCount] = useState<number | null>(null);
  useEffect(() => {
    source
      .getAgents("30", scope)
      .then((response) =>
        setPointCount(response.charts.autonomyTrend?.points.length ?? 0)
      )
      .catch(() => setPointCount(-1));
  }, [source, scope]);
  return (
    <div>autonomy-points:{pointCount === null ? "pending" : pointCount}</div>
  );
}

function TileProbe({
  withPayloadAvailability = false,
  withProvenance = false,
  withMePayloadAvailability = false,
}: {
  withPayloadAvailability?: boolean;
  withProvenance?: boolean;
  withMePayloadAvailability?: boolean;
}) {
  const source = useInsightsDataSource();
  const payloadAvailability = withPayloadAvailability
    ? { "kpi:merged": InsightsTileAvailabilityState.Available }
    : undefined;
  const payloadGitHubProvenance = withProvenance
    ? {
        checkedAt: "2026-07-06T00:00:00.000Z",
        state: InsightsGitHubProvenanceState.Active,
      }
    : undefined;
  const orgAvailability = source.getTileAvailability?.({
    tileId: "kpi:merged",
    section: InsightsSection.Delivery,
    scope: InsightsScope.Org,
    payloadAvailability,
    payloadGitHubProvenance,
  });
  const meAvailability = source.getTileAvailability?.({
    tileId: "kpi:merged",
    section: InsightsSection.Delivery,
    scope: InsightsScope.Me,
    payloadAvailability: withMePayloadAvailability
      ? {
          "kpi:merged": InsightsTileAvailabilityState.Available,
          "kpi:merge-rate": InsightsTileAvailabilityState.Available,
        }
      : undefined,
  });
  return (
    <div>
      <div>scopes:{source.availableScopes.join(",")}</div>
      <div>org:{orgAvailability?.state}</div>
      <div>local:{meAvailability?.state}</div>
      <div>action:{source.githubConnect?.action}</div>
      <button onClick={() => source.githubConnect?.onConnect?.()} type="button">
        connect
      </button>
    </div>
  );
}

function ChartTileProbe({ state }: { state: InsightsTileAvailabilityState }) {
  const source = useInsightsDataSource();
  const availability = source.getTileAvailability?.({
    tileId: "chart:prByRepo",
    section: InsightsSection.Delivery,
    scope: InsightsScope.Org,
    payloadAvailability: { "chart:prByRepo": state },
    payloadGitHubProvenance: {
      checkedAt: "2026-08-29T00:00:00.000Z",
      state: InsightsGitHubProvenanceState.Active,
    },
  });
  return <div>chart:{availability?.state}</div>;
}

function renderWithProvider(
  children: ReactNode,
  queryClient = createQueryClient()
) {
  render(
    <QueryClientProvider client={queryClient}>
      <DesktopInsightsProvider>{children}</DesktopInsightsProvider>
    </QueryClientProvider>
  );
}

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function installDesktopApi({
  githubIntegrationStatus = null,
  getGitHubIntegrationStatus = vi.fn(async () => githubIntegrationStatus),
  openGitHubConnect = vi.fn(async () => ({ ok: true })),
}: {
  githubIntegrationStatus?: Awaited<
    ReturnType<NonNullable<Window["desktopApi"]["getGitHubIntegrationStatus"]>>
  >;
  getGitHubIntegrationStatus?: ReturnType<typeof vi.fn>;
  openGitHubConnect?: ReturnType<typeof vi.fn>;
} = {}) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: {
        getInsights: getInsightsMock,
      },
      getGitHubIntegrationStatus,
      openGitHubConnect,
    },
  });
}

function legacyConnectedGitHubStatus(): GitHubIntegrationStatus {
  return {
    connected: true,
    installation: {
      accountLogin: "closedloop-ai",
      accountType: "Organization",
      claimedAt: "2026-07-06T00:00:00.000Z",
      createdAt: "2026-07-06T00:00:00.000Z",
      id: "github-installation-1",
      installationId: "12345",
      repositoryCount: 1,
      repositorySelection: "all",
      status: GitHubInstallationStatus.Active,
    },
  };
}

function createDeferredGitHubStatus(): {
  promise: Promise<GitHubIntegrationStatus | null>;
  resolve: (status: GitHubIntegrationStatus | null) => void;
} {
  let resolveStatus: (status: GitHubIntegrationStatus | null) => void =
    () => {};
  const promise = new Promise<GitHubIntegrationStatus | null>((resolve) => {
    resolveStatus = resolve;
  });
  return { promise, resolve: resolveStatus };
}

function authState(
  overrides: Partial<{
    beginSignIn: ReturnType<typeof vi.fn>;
    state: { status: string };
  }> = {}
) {
  return {
    beginSignIn: vi.fn(async () => ({ ok: true })),
    state: { status: "authenticated" },
    ...overrides,
  };
}
