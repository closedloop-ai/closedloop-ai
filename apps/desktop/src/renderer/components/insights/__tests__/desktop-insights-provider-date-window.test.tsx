import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { useInsightsDataSource } from "@repo/app/insights/data/insights-data-source";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: useDesktopAuthMock,
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: useDesktopAppCoreModeMock,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: useApiClientMock,
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: useFeatureFlagEnabledOptionalMock,
}));

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const OVERLAY_DEADLINE_MS = 4000;

describe("DesktopInsightsProvider local overlay deadline (ISS-10413)", () => {
  beforeEach(resetMocks);
  afterEach(() => {
    vi.useRealTimers();
    resetMocks();
  });

  it("delivers the cloud response when the local overlay read never settles", async () => {
    vi.useFakeTimers();
    apiGetMock.mockResolvedValue({
      kpis: [],
      charts: { activityHeatmap: { days: [], cells: [] } },
    });
    getInsightsMock.mockImplementationOnce(() => new Promise(() => undefined));
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<UtilizationHeatmapProbe scope={InsightsScope.Me} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(OVERLAY_DEADLINE_MS - 1);
    });
    expect(screen.getByText("heatmap-cells:pending")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByText("heatmap-cells:0")).toBeTruthy();
  });

  it("still prefers the local slice when the local read beats the deadline", async () => {
    vi.useFakeTimers();
    apiGetMock.mockResolvedValue({ kpis: [], charts: {} });
    getInsightsMock.mockResolvedValueOnce({
      kpis: [],
      charts: {
        activityHeatmap: {
          days: ["2026-07-01"],
          cells: [{ day: "2026-07-01", hour: 9, human: 3, agent: 5 }],
        },
      },
    });
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(authState());
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);

    renderWithProvider(<UtilizationHeatmapProbe scope={InsightsScope.Me} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("heatmap-cells:1")).toBeTruthy();
  });
});

describe("DesktopInsightsProvider session date basis (ISS-10541)", () => {
  beforeEach(resetMocks);
  afterEach(resetMocks);

  it("sends NO date basis with a local read, whatever the flag service says", async () => {
    useFeatureFlagEnabledOptionalMock.mockReturnValue(true);
    installDesktopApi();
    useDesktopAuthMock.mockReturnValue(
      authState({ state: { status: "signed_out" } })
    );
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);

    renderWithProvider(<InvokeReadsProbe scope={InsightsScope.Me} />);

    await waitFor(() =>
      expect(getInsightsMock).toHaveBeenCalledWith(
        InsightsSection.Utilization,
        "30",
        InsightsScope.Me
      )
    );
    for (const call of getInsightsMock.mock.calls) {
      expect(call).toHaveLength(3);
    }
  });
});

function resetMocks() {
  vi.restoreAllMocks();
  useDesktopAuthMock.mockReset();
  useDesktopAppCoreModeMock.mockReset();
  useApiClientMock.mockReset();
  useApiClientMock.mockReturnValue({ get: apiGetMock });
  apiGetMock.mockClear();
  getInsightsMock.mockClear();
  useFeatureFlagEnabledOptionalMock.mockReset();
  useFeatureFlagEnabledOptionalMock.mockReturnValue(undefined);
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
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

function renderWithProvider(children: ReactNode) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DesktopInsightsProvider>{children}</DesktopInsightsProvider>
    </QueryClientProvider>
  );
}

function installDesktopApi() {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: { getInsights: getInsightsMock },
      getGitHubIntegrationStatus: vi.fn(async () => null),
      openGitHubConnect: vi.fn(async () => ({ ok: true })),
    },
  });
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
