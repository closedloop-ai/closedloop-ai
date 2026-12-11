import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import { DashboardContentState } from "../dashboard-content-state";
import { DashboardTourAnchor } from "../dashboard-tour-anchors";
import { InsightsOverviewDashboard } from "../insights-overview-dashboard";
import { withDashboardQueryClient } from "./dashboard-query-client";

const hooks = vi.hoisted(() => ({
  useAgentSessions: vi.fn(),
  useAgentsInsights: vi.fn(),
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
}));

vi.mock("@repo/app/insights/hooks/use-insights", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/app/insights/hooks/use-insights")
  >()),
  useDeliveryInsights: hooks.useDeliveryInsights,
  useUtilizationInsights: hooks.useUtilizationInsights,
  useAgentsInsights: hooks.useAgentsInsights,
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessions: hooks.useAgentSessions,
}));

vi.mock("../dashboard-rows", () => ({ DashboardRowContent: () => null }));
vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));

const DEGRADED_COPY =
  "Dashboard metrics are temporarily unavailable. Refresh to try again.";
const EMPTY_TITLE = "No agent sessions yet";
const RANGE_EMPTY_TITLE = "No matching sessions";
const RANGE_EMPTY_DESCRIPTION =
  "No sessions were active in the selected date range.";
const SHOW_ALL_TIME = "Show all time";
const ANCHORS_ABSENT_WHEN_EMPTY = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Autonomy,
  DashboardTourAnchor.Frustration,
  DashboardTourAnchor.Prs,
  DashboardTourAnchor.Distribution,
];

const EMPTY_SERIES = { points: [], series: [] };
const DELIVERY = { charts: {}, kpis: [] };
const UTILIZATION = { charts: { eventActivity: EMPTY_SERIES }, kpis: [] };
const AGENTS = {
  charts: { modelBreakdown: [], modelUsageOverTime: EMPTY_SERIES },
  kpis: [],
};

function succeeded(data: unknown) {
  return {
    isPlaceholderData: false,
    data,
    isError: false,
    isFetching: false,
    isLoading: false,
    isSuccess: true,
  };
}

function pending() {
  return {
    isPlaceholderData: false,
    data: undefined,
    isError: false,
    isFetching: true,
    isLoading: true,
    isSuccess: false,
  };
}

function failed() {
  return {
    isPlaceholderData: false,
    data: undefined,
    isError: true,
    isFetching: false,
    isLoading: false,
    isSuccess: false,
  };
}

function createInsightsDataSource(): InsightsDataSource {
  return {
    availableScopes: [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getAgents: () => Promise.reject(new Error("mocked by hook")),
    getDelivery: () => Promise.reject(new Error("mocked by hook")),
    getTileAvailability: () => ({ state: BranchKpiState.Available }),
    getUtilization: () => Promise.reject(new Error("mocked by hook")),
  };
}

let queryClient = createTestQueryClient();

function dashboardTree(reported: DashboardContentState[]) {
  return withDashboardQueryClient(
    <InsightsDataSourceProvider value={createInsightsDataSource()}>
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <InsightsOverviewDashboard
          emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
          getSessionHref={() => "/x"}
          onContentStateChange={(state) => reported.push(state)}
        />
      </FeatureFlagAdapterProvider>
    </InsightsDataSourceProvider>,
    queryClient
  );
}

function renderDashboard(): DashboardContentState[] {
  const reported: DashboardContentState[] = [];
  render(dashboardTree(reported));
  return reported;
}

function anchor(key: DashboardTourAnchor): Element | null {
  return document.querySelector(`[data-tour="${key}"]`);
}

function mockSessionReads({
  window: windowRead,
  allTime,
}: {
  window: ReturnType<typeof succeeded>;
  allTime: ReturnType<typeof succeeded>;
}): void {
  hooks.useAgentSessions.mockImplementation(
    (filters: { countOnly?: boolean }) =>
      filters.countOnly === true ? allTime : windowRead
  );
}

function allTimeReadOptions(): { enabled?: boolean }[] {
  return hooks.useAgentSessions.mock.calls
    .filter(([filters]) => filters?.countOnly === true)
    .map(([, options]) => options ?? {});
}

function failEverySection(): void {
  hooks.useDeliveryInsights.mockReturnValue(failed());
  hooks.useUtilizationInsights.mockReturnValue(failed());
  hooks.useAgentsInsights.mockReturnValue(failed());
}

describe("InsightsOverviewDashboard content-state report (PLN-1875 Step 8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    queryClient = createTestQueryClient();
    hooks.useDeliveryInsights.mockReturnValue(succeeded(DELIVERY));
    hooks.useUtilizationInsights.mockReturnValue(succeeded(UTILIZATION));
    hooks.useAgentsInsights.mockReturnValue(succeeded(AGENTS));
    hooks.useAgentSessions.mockReturnValue(
      succeeded({ items: [{ id: "s0" }], total: 3 })
    );
  });

  it("reports ready once every section and the session list have settled, over a page with an anchor on it", () => {
    expect(renderDashboard()).toEqual([DashboardContentState.Ready]);
    expect(anchor(DashboardTourAnchor.Stats)).not.toBeNull();
  });

  it("publishes once per change of state, not once per render of the listener", () => {
    const reported: DashboardContentState[] = [];
    const { rerender } = render(dashboardTree(reported));

    rerender(dashboardTree(reported));

    expect(reported).toEqual([DashboardContentState.Ready]);
  });

  it("reports loading while a section is still in flight", () => {
    hooks.useDeliveryInsights.mockReturnValue(pending());

    expect(renderDashboard()).toEqual([DashboardContentState.Loading]);
  });

  it("reports loading while the session list has not settled, with every section in", () => {
    hooks.useAgentSessions.mockReturnValue(pending());

    expect(renderDashboard()).toEqual([DashboardContentState.Loading]);
  });

  it("reports degraded for the failed branch, which draws no row at all", () => {
    failEverySection();

    expect(renderDashboard()).toEqual([DashboardContentState.Degraded]);
    expect(screen.getByText(DEGRADED_COPY)).toBeDefined();
    expect(document.querySelector("[data-tour]")).toBeNull();
  });

  it("reports ready, not degraded, when one section failed and the others resolved", () => {
    hooks.useUtilizationInsights.mockReturnValue(failed());

    expect(renderDashboard()).toEqual([DashboardContentState.Ready]);
    expect(screen.queryByText(DEGRADED_COPY)).toBeNull();
    expect(anchor(DashboardTourAnchor.Prs)).not.toBeNull();
  });

  it("reports ready when the session list came back an error", () => {
    hooks.useAgentSessions.mockReturnValue(failed());

    expect(renderDashboard()).toEqual([DashboardContentState.Ready]);
  });

  it("reports empty for a freshly-onboarded org with nothing synced", () => {
    mockSessionReads({
      allTime: succeeded({ items: [], total: 0 }),
      window: succeeded({ items: [], total: 0 }),
    });

    expect(renderDashboard()).toEqual([DashboardContentState.Empty]);
    expect(screen.getByText(EMPTY_TITLE)).toBeDefined();
    expect(anchor(DashboardTourAnchor.GettingStarted)).not.toBeNull();
    for (const absent of ANCHORS_ABSENT_WHEN_EMPTY) {
      expect(anchor(absent)).toBeNull();
    }
  });

  it("reports quiet, not empty, for an org whose sessions are older than the pinned window", () => {
    mockSessionReads({
      allTime: succeeded({ items: [{ id: "s-old" }], total: 12 }),
      window: succeeded({ items: [], total: 0 }),
    });

    expect(renderDashboard()).toEqual([DashboardContentState.Quiet]);
    expect(screen.getByText(EMPTY_TITLE)).toBeDefined();
    expect(anchor(DashboardTourAnchor.GettingStarted)).not.toBeNull();
  });

  it("reports loading, not empty, while the all-time count is still in flight", () => {
    mockSessionReads({
      allTime: pending(),
      window: succeeded({ items: [], total: 0 }),
    });

    expect(renderDashboard()).toEqual([DashboardContentState.Loading]);
    expect(screen.getByText(EMPTY_TITLE)).toBeDefined();
  });

  it("reports quiet, not empty, when the all-time count could not be read", () => {
    mockSessionReads({
      allTime: failed(),
      window: succeeded({ items: [], total: 0 }),
    });

    expect(renderDashboard()).toEqual([DashboardContentState.Quiet]);
    expect(screen.getByText(EMPTY_TITLE)).toBeDefined();
  });

  it("asks for the all-time count only once the pinned window has come back empty", () => {
    renderDashboard();

    expect(allTimeReadOptions()).not.toHaveLength(0);
    for (const options of allTimeReadOptions()) {
      expect(options.enabled).toBe(false);
    }
  });

  it("issues the all-time count over the whole history, not the pinned window", () => {
    mockSessionReads({
      allTime: succeeded({ items: [], total: 0 }),
      window: succeeded({ items: [], total: 0 }),
    });

    renderDashboard();

    const [filters] = hooks.useAgentSessions.mock.calls.find(
      ([candidate]) => candidate?.countOnly === true
    ) as [{ startDate?: string; endDate?: string }];
    expect(filters.startDate).toBeUndefined();
    expect(filters.endDate).toBeUndefined();
  });

  it("reports degraded, not empty, when a failed read also has no sessions", () => {
    failEverySection();
    hooks.useAgentSessions.mockReturnValue(succeeded({ items: [], total: 0 }));

    expect(renderDashboard()).toEqual([DashboardContentState.Degraded]);
  });

  it("reports neither empty nor degraded when a PARTIAL failure meets a zero count", () => {
    hooks.useUtilizationInsights.mockReturnValue(failed());
    hooks.useAgentSessions.mockReturnValue(succeeded({ items: [], total: 0 }));

    expect(renderDashboard()).toEqual([DashboardContentState.Ready]);
    expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
    expect(screen.queryByText(DEGRADED_COPY)).toBeNull();
  });

  describe("when the selected range hides sessions the org has (ISS-11927)", () => {
    function sessionsKpiByPeriod(byPeriod: Record<string, number>): void {
      hooks.useUtilizationInsights.mockImplementation((period: string) =>
        succeeded({
          ...UTILIZATION,
          kpis: [{ key: "sessions", value: byPeriod[period] ?? 0 }],
        })
      );
    }

    function dormantOrg(): void {
      mockSessionReads({
        allTime: succeeded({ items: [{ id: "s-old" }], total: 29 }),
        window: succeeded({ items: [], total: 0 }),
      });
    }

    it("draws the date-range empty with Show all time, never the never-synced body", () => {
      dormantOrg();
      sessionsKpiByPeriod({ "7": 0, all: 29 });

      expect(renderDashboard()).toEqual([DashboardContentState.Quiet]);
      expect(screen.getByText(RANGE_EMPTY_TITLE)).toBeDefined();
      expect(screen.getByText(RANGE_EMPTY_DESCRIPTION)).toBeDefined();
      expect(screen.getByRole("button", { name: SHOW_ALL_TIME })).toBeDefined();
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
      for (const absent of ANCHORS_ABSENT_WHEN_EMPTY) {
        expect(anchor(absent)).toBeNull();
      }
    });

    it("widens to all time on Show all time and draws the rows it was hiding", () => {
      dormantOrg();
      sessionsKpiByPeriod({ "7": 0, all: 29 });
      const reported = renderDashboard();

      fireEvent.click(screen.getByRole("button", { name: SHOW_ALL_TIME }));

      expect(hooks.useUtilizationInsights).toHaveBeenLastCalledWith(
        "all",
        expect.anything(),
        undefined
      );
      expect(reported.at(-1)).toBe(DashboardContentState.Ready);
      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
      expect(anchor(DashboardTourAnchor.Stats)).not.toBeNull();
    });

    it("holds the date-range empty, never the never-synced body, while the all-time read is in flight", () => {
      dormantOrg();
      const sevenDay = {
        ...UTILIZATION,
        kpis: [{ key: "sessions", value: 0 }],
      };
      let allTimeLanded = false;
      hooks.useUtilizationInsights.mockImplementation((period: string) => {
        if (period !== "all") {
          return succeeded(sevenDay);
        }
        return allTimeLanded
          ? succeeded({
              ...UTILIZATION,
              kpis: [{ key: "sessions", value: 29 }],
            })
          : { ...succeeded(sevenDay), isPlaceholderData: true };
      });
      const reported: DashboardContentState[] = [];
      const { rerender } = render(dashboardTree(reported));

      fireEvent.click(screen.getByRole("button", { name: SHOW_ALL_TIME }));

      expect(hooks.useUtilizationInsights).toHaveBeenLastCalledWith(
        "all",
        expect.anything(),
        undefined
      );
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
      expect(anchor(DashboardTourAnchor.GettingStarted)).toBeNull();
      expect(screen.getByText(RANGE_EMPTY_TITLE)).toBeDefined();
      expect(reported).not.toContain(DashboardContentState.Empty);

      allTimeLanded = true;
      rerender(dashboardTree(reported));

      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
      expect(anchor(DashboardTourAnchor.Stats)).not.toBeNull();
      expect(reported.at(-1)).toBe(DashboardContentState.Ready);
    });

    it("draws the rows for a dormant org whose selected range does have sessions", () => {
      dormantOrg();
      sessionsKpiByPeriod({ "7": 4 });

      expect(renderDashboard()).toEqual([DashboardContentState.Ready]);
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
      expect(anchor(DashboardTourAnchor.Stats)).not.toBeNull();
    });

    it("keeps the never-synced body for an org with no sessions at all", () => {
      mockSessionReads({
        allTime: succeeded({ items: [], total: 0 }),
        window: succeeded({ items: [], total: 0 }),
      });
      sessionsKpiByPeriod({ "7": 0 });

      expect(renderDashboard()).toEqual([DashboardContentState.Empty]);
      expect(screen.getByText(EMPTY_TITLE)).toBeDefined();
      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
    });

    it("does not offer Show all time while the window's count is carried over from the previous range", () => {
      dormantOrg();
      hooks.useUtilizationInsights.mockReturnValue({
        ...succeeded({
          ...UTILIZATION,
          kpis: [{ key: "sessions", value: 0 }],
        }),
        isPlaceholderData: true,
      });

      renderDashboard();

      expect(screen.queryByText(RANGE_EMPTY_TITLE)).toBeNull();
      expect(screen.queryByText(EMPTY_TITLE)).toBeNull();
    });
  });
});
