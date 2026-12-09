import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { useInsightsDataSource } from "@repo/app/insights/data/insights-data-source";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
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
} = vi.hoisted(() => ({
  useDesktopAuthMock: vi.fn(),
  useDesktopAppCoreModeMock: vi.fn(),
  useApiClientMock: vi.fn(),
  apiGetMock: vi.fn(async (_url: string) => ({ charts: {}, kpis: [] })),
  getInsightsMock: vi.fn(
    async (_section: string, _period: string, _scope: string) => ({
      charts: {},
      kpis: [],
    })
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

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const POPULATED_HEATMAP = {
  days: ["2026-07-01", "2026-07-02"],
  cells: [
    { day: "2026-07-01", hour: 9, human: 3, agent: 5 },
    { day: "2026-07-02", hour: 14, human: 1, agent: 8 },
  ],
};
const LOCAL_HEATMAP = {
  days: ["2026-07-01"],
  cells: [
    { day: "2026-07-01", hour: 3, human: 7, agent: 7 },
    { day: "2026-07-01", hour: 4, human: 1, agent: 1 },
    { day: "2026-07-01", hour: 5, human: 2, agent: 2 },
  ],
};
const AGENTS_AND_UTILIZATION = [
  InsightsSection.Agents,
  InsightsSection.Utilization,
].sort();
const MEASURED_TREND = {
  series: [{ key: "autonomy", label: "Autonomy" }],
  points: [{ date: "2026-07-01", values: { autonomy: 42 } }],
};
const LOCAL_TREND = {
  series: [{ key: "autonomy", label: "Autonomy" }],
  points: [
    { date: "2026-07-01", values: { autonomy: 10 } },
    { date: "2026-07-02", values: { autonomy: 20 } },
  ],
};
const UNMEASURED_TREND = {
  series: [{ key: "autonomy", label: "Autonomy" }],
  points: [{ date: "2026-07-01", values: { autonomy: null } }],
};

describe("Cloud-mode local fallback reads (ISS-13647)", () => {
  beforeEach(resetMocks);
  afterEach(resetMocks);

  it("starts no Utilization read when the cloud heatmap is populated, and still reads Agents", async () => {
    cloudResponds({
      activityHeatmap: POPULATED_HEATMAP,
      autonomyTrend: MEASURED_TREND,
    });
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:2 points:1")).toBeTruthy();
    expect(localReadSections()).toEqual([InsightsSection.Agents]);
  });

  it("settles a populated cloud heatmap while a local read would stay unresolved", async () => {
    cloudResponds({ activityHeatmap: POPULATED_HEATMAP });
    getInsightsMock.mockImplementation(() => new Promise(() => undefined));
    mountCloud(<HeatmapProbe />);

    expect(await screen.findByText("cells:2")).toBeTruthy();
    expect(getInsightsMock).not.toHaveBeenCalled();
  });

  it("reads Utilization locally once when the heatmap slice is absent", async () => {
    cloudResponds({ autonomyTrend: MEASURED_TREND });
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:3 points:1")).toBeTruthy();
    expect(localReadSections()).toEqual(AGENTS_AND_UTILIZATION);
  });

  it("reads Utilization locally once when the heatmap slice has no cells", async () => {
    cloudResponds({
      activityHeatmap: { days: [], cells: [] },
      autonomyTrend: MEASURED_TREND,
    });
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:3 points:1")).toBeTruthy();
    expect(localReadSections()).toEqual(AGENTS_AND_UTILIZATION);
  });

  it("still reads Agents locally when only the autonomy trend is missing", async () => {
    cloudResponds({ activityHeatmap: POPULATED_HEATMAP });
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:2 points:2")).toBeTruthy();
    expect(localReadSections()).toEqual([InsightsSection.Agents]);
  });

  it("treats a trend with no measured values as missing", async () => {
    cloudResponds({
      activityHeatmap: POPULATED_HEATMAP,
      autonomyTrend: UNMEASURED_TREND,
    });
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:2 points:2")).toBeTruthy();
    expect(localReadSections()).toEqual([InsightsSection.Agents]);
  });

  it("returns the cloud response when the needed local read fails", async () => {
    cloudResponds({});
    getInsightsMock.mockRejectedValue(new Error("db host exited"));
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:0 points:0")).toBeTruthy();
    await waitFor(() => expect(getInsightsMock).toHaveBeenCalledTimes(2));
  });

  it("surfaces a cloud error without any local read", async () => {
    apiGetMock.mockRejectedValue(new Error("cloud down"));
    mountCloud(<SlicesProbe scope={InsightsScope.Me} />);

    expect(await screen.findByText("cells:-1 points:-1")).toBeTruthy();
    expect(localReadSections()).toEqual([InsightsSection.Agents]);
  });

  it("never reads locally for the organization scope, even with empty slices", async () => {
    cloudResponds({});
    getInsightsMock.mockResolvedValue(localResponse());
    mountCloud(<SlicesProbe scope={InsightsScope.Org} />);

    expect(await screen.findByText("cells:0 points:0")).toBeTruthy();
    expect(getInsightsMock).not.toHaveBeenCalled();
  });
});

function cloudResponds(charts: Record<string, unknown>) {
  apiGetMock.mockResolvedValue({ kpis: [], charts });
}

function localResponse() {
  return {
    kpis: [],
    charts: { activityHeatmap: LOCAL_HEATMAP, autonomyTrend: LOCAL_TREND },
  };
}

function localReadSections(): string[] {
  return getInsightsMock.mock.calls.map(([section]) => section).sort();
}

function resetMocks() {
  vi.restoreAllMocks();
  useDesktopAuthMock.mockReset();
  useDesktopAppCoreModeMock.mockReset();
  useApiClientMock.mockReset();
  useApiClientMock.mockReturnValue({ get: apiGetMock });
  apiGetMock.mockReset();
  getInsightsMock.mockReset();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
}

function mountCloud(children: ReactNode) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      db: { getInsights: getInsightsMock },
      getGitHubIntegrationStatus: vi.fn(async () => null),
      openGitHubConnect: vi.fn(async () => ({ ok: true })),
    },
  });
  useDesktopAuthMock.mockReturnValue({
    beginSignIn: vi.fn(async () => ({ ok: true })),
    state: { status: "authenticated" },
  });
  useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Cloud);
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

function HeatmapProbe() {
  const source = useInsightsDataSource();
  const [cells, setCells] = useState<number | null>(null);
  useEffect(() => {
    source
      .getUtilization("30", InsightsScope.Me)
      .then((response) =>
        setCells(response.charts.activityHeatmap?.cells.length ?? 0)
      )
      .catch(() => setCells(-1));
  }, [source]);
  return <div>cells:{cells === null ? "pending" : cells}</div>;
}

function SlicesProbe({ scope }: { scope: InsightsScope }) {
  const source = useInsightsDataSource();
  const [cells, setCells] = useState<number | null>(null);
  const [points, setPoints] = useState<number | null>(null);
  useEffect(() => {
    source
      .getUtilization("30", scope)
      .then((response) =>
        setCells(response.charts.activityHeatmap?.cells.length ?? 0)
      )
      .catch(() => setCells(-1));
    source
      .getAgents("30", scope)
      .then((response) =>
        setPoints(response.charts.autonomyTrend?.points.length ?? 0)
      )
      .catch(() => setPoints(-1));
  }, [source, scope]);
  return cells === null || points === null ? (
    <div>pending</div>
  ) : (
    <div>
      cells:{cells} points:{points}
    </div>
  );
}
