import { KpiFormat } from "@closedloop-ai/loops-api/insights";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import { DashboardRowContent } from "@repo/app/insights/components/overview/dashboard-rows";
import { DASHBOARD_ROWS } from "@repo/app/insights/components/overview/dashboard-tiles";
import { useUtilizationInsights } from "@repo/app/insights/hooks/use-insights";
import { InsightsKpiKey } from "@repo/app/insights/lib/kpi-polarity";
import { SESSION_COUNT_SITE } from "@repo/app/shared/counts/session-count-population-reconciliation";
import { SESSION_COUNT_SITE_DECLARING_MODULES } from "@repo/app/shared/counts/session-count-render-site";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import {
  DASHBOARD_KPI_TILE_COUNT_SITE,
  DesktopInsightsProvider,
} from "../desktop-insights-provider";

const HOST_MODULE =
  "apps/desktop/src/renderer/components/insights/desktop-insights-provider.tsx";
const LOCAL_SESSION_COUNT = 412;
const PERIOD = "30";

const { useDesktopAppCoreModeMock } = vi.hoisted(() => ({
  useDesktopAppCoreModeMock: vi.fn(),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    beginSignIn: vi.fn(async () => ({ ok: true })),
    state: { status: "signed_out" },
  }),
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: useDesktopAppCoreModeMock,
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: vi.fn(async () => ({ charts: {}, kpis: [] })) }),
}));

const getInsights = vi.fn(async (section: string) =>
  section === InsightsSection.Utilization
    ? {
        charts: { eventActivity: { points: [] } },
        kpis: [
          {
            key: InsightsKpiKey.Sessions,
            label: "Sessions",
            value: LOCAL_SESSION_COUNT,
            format: KpiFormat.Number,
            sub: "agent sessions run",
            deltaPct: null,
          },
        ],
      }
    : { charts: {}, kpis: [] }
);

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

afterEach(() => {
  vi.clearAllMocks();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

const statsRow = DASHBOARD_ROWS.find((row) => row.tour === "stats");

function SessionsKpiRow() {
  const utilization = useUtilizationInsights(PERIOD, InsightsScope.Me);
  if (!(statsRow && utilization.data)) {
    return null;
  }
  return (
    <FeatureFlagAdapterProvider adapter={createStaticFeatureFlagAdapter()}>
      <DashboardRowContent
        autonomySeries={undefined}
        getTileAvailability={undefined}
        heatmap={undefined}
        modelSeries={undefined}
        row={statsRow}
        sections={{ [InsightsSection.Utilization]: utilization.data }}
      />
    </FeatureFlagAdapterProvider>
  );
}

async function findSessionsCard(): Promise<HTMLElement> {
  const title = await screen.findByText("Sessions");
  const card = title.closest<HTMLElement>('[data-slot="card"]');
  if (!card) {
    throw new Error("the Sessions title rendered outside a card");
  }
  return card;
}

describe("ISS-10660: the desktop insights host draws the this-device dashboard Sessions count", () => {
  it("is the module the registry names for the site it declares", () => {
    expect(DASHBOARD_KPI_TILE_COUNT_SITE).toBe(
      SESSION_COUNT_SITE.DashboardKpiTileThisDevice
    );
    expect(
      SESSION_COUNT_SITE_DECLARING_MODULES[DASHBOARD_KPI_TILE_COUNT_SITE]
    ).toContain(HOST_MODULE);
  });

  it("serves this machine's Utilization Sessions KPI to the tile's read", async () => {
    useDesktopAppCoreModeMock.mockReturnValue(DesktopAppCoreMode.Local);
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: {
        db: { getInsights },
        getGitHubIntegrationStatus: vi.fn(async () => null),
        openGitHubConnect: vi.fn(async () => ({ ok: true })),
      },
    });

    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <DesktopInsightsProvider>
          <SessionsKpiRow />
        </DesktopInsightsProvider>
      </QueryClientProvider>
    );

    expect((await findSessionsCard()).textContent).toContain(
      String(LOCAL_SESSION_COUNT)
    );
  });
});
