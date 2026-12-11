import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import { DashboardTourAnchor } from "../dashboard-tour-anchors";
import { InsightsOverviewDashboard } from "../insights-overview-dashboard";
import { withDashboardQueryClient } from "./dashboard-query-client";

const hooks = vi.hoisted(() => ({
  useDeliveryInsights: vi.fn(),
  useUtilizationInsights: vi.fn(),
  useAgentsInsights: vi.fn(),
  useAgentSessions: vi.fn(),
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

vi.mock("../dashboard-rows", () => ({
  DashboardRowContent: () => null,
}));

vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));

const emptySeries = { series: [], points: [] };
const delivery = { kpis: [], charts: {} };
const agents = {
  kpis: [],
  charts: { modelUsageOverTime: emptySeries, modelBreakdown: [] },
};
const utilizationWithoutHeatmap = {
  kpis: [],
  charts: { eventActivity: emptySeries },
};
const utilizationWithHeatmap = {
  kpis: [],
  charts: {
    eventActivity: emptySeries,
    activityHeatmap: { cells: [], maxValue: 0 },
  },
};

const EXPECTED_ANCHORS = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Prs,
] as const;

const SESSIONS_ERROR_COPY = "Recent sessions are temporarily unavailable.";

const EMPTY_STATE_TITLE = "No agent sessions yet";

const EMPTY_ACTION_LABEL = "Connect something";

describe("InsightsOverviewDashboard tour anchors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    hooks.useDeliveryInsights.mockReturnValue(succeeded(delivery));
    hooks.useUtilizationInsights.mockReturnValue(
      succeeded(utilizationWithoutHeatmap)
    );
    hooks.useAgentsInsights.mockReturnValue(succeeded(agents));
    hooks.useAgentSessions.mockReturnValue(
      succeeded({ total: 3, items: [{ id: "s0" }] })
    );
  });

  it("resolves the six tour-step anchors when the activity heatmap is present", () => {
    hooks.useUtilizationInsights.mockReturnValue(
      succeeded(utilizationWithHeatmap)
    );

    renderDashboard();

    for (const anchor of EXPECTED_ANCHORS) {
      expect(anchorElement(anchor)).not.toBeNull();
    }
  });

  it("anchors recent sessions under the activity row when the heatmap is present", () => {
    hooks.useUtilizationInsights.mockReturnValue(
      succeeded(utilizationWithHeatmap)
    );

    renderDashboard();

    expect(siblingSessionsAnchor(DashboardTourAnchor.Activity)).not.toBeNull();
    expect(siblingSessionsAnchor(DashboardTourAnchor.Stats)).toBeNull();
  });

  it("rings the metrics row alone, not the cards stacked beneath it", () => {
    renderDashboard();

    const statsAnchor = anchorElement(DashboardTourAnchor.Stats);

    expect(statsAnchor).not.toBeNull();
    expect(
      statsAnchor?.querySelector(`[data-tour="${DashboardTourAnchor.Impact}"]`)
    ).toBeNull();
    expect(
      statsAnchor?.querySelector(
        `[data-tour="${DashboardTourAnchor.Sessions}"]`
      )
    ).toBeNull();
  });

  it("keeps the recent-sessions anchor when the heatmap is absent and the activity row is dropped", () => {
    renderDashboard();

    expect(anchorElement(DashboardTourAnchor.Activity)).toBeNull();
    expect(anchorElement(DashboardTourAnchor.Sessions)).not.toBeNull();
    expect(siblingSessionsAnchor(DashboardTourAnchor.Stats)).not.toBeNull();
  });

  it("withholds the recent-sessions anchor when that read failed, and keeps every other one", () => {
    hooks.useAgentSessions.mockReturnValue(failed());

    renderDashboard();

    expect(anchorElement(DashboardTourAnchor.Sessions)).toBeNull();
    expect(document.body.textContent).toContain(SESSIONS_ERROR_COPY);
    expect(anchorElement(DashboardTourAnchor.Stats)).not.toBeNull();
    expect(anchorElement(DashboardTourAnchor.Impact)).not.toBeNull();
    expect(anchorElement(DashboardTourAnchor.Models)).not.toBeNull();
    expect(anchorElement(DashboardTourAnchor.Prs)).not.toBeNull();
  });

  it("anchors the empty state so a zero-session org has something to ring", () => {
    hooks.useAgentSessions.mockReturnValue(succeeded({ total: 0, items: [] }));

    renderDashboard();

    expect(anchorElement(DashboardTourAnchor.GettingStarted)).not.toBeNull();
    expect(
      anchorElement(DashboardTourAnchor.GettingStarted)?.textContent
    ).toContain(EMPTY_STATE_TITLE);
    for (const anchor of EXPECTED_ANCHORS) {
      expect(anchorElement(anchor)).toBeNull();
    }
  });

  it("puts the surface's own action inside the ringed empty state", () => {
    hooks.useAgentSessions.mockReturnValue(succeeded({ total: 0, items: [] }));

    renderDashboard(<button type="button">{EMPTY_ACTION_LABEL}</button>);

    expect(
      anchorElement(DashboardTourAnchor.GettingStarted)?.querySelector("button")
        ?.textContent
    ).toBe(EMPTY_ACTION_LABEL);
  });

  it("emits no action SLOT at all when the surface supplies none", () => {
    hooks.useAgentSessions.mockReturnValue(succeeded({ total: 0, items: [] }));

    renderDashboard();

    const ringed = anchorElement(DashboardTourAnchor.GettingStarted);
    expect(ringed?.querySelector("[data-slot='empty-content']")).toBeNull();
    expect(ringed?.querySelector("button")).toBeNull();
  });

  it("emits no getting-started anchor on a dashboard that drew its rows", () => {
    renderDashboard();

    expect(anchorElement(DashboardTourAnchor.GettingStarted)).toBeNull();
    expect(anchorElement(DashboardTourAnchor.Stats)).not.toBeNull();
  });
});

function succeeded(data: unknown) {
  return {
    isPlaceholderData: false,
    isSuccess: true,
    isError: false,
    isLoading: false,
    isFetching: false,
    data,
  };
}

function failed() {
  return {
    isSuccess: false,
    isError: true,
    isLoading: false,
    isFetching: false,
    data: undefined,
  };
}

function anchorElement(anchor: DashboardTourAnchor) {
  return document.querySelector(`[data-tour="${anchor}"]`);
}

function siblingSessionsAnchor(row: DashboardTourAnchor): Element | null {
  const block = document.querySelector(`[data-tour="${row}"]`)?.parentElement;
  if (!block) {
    return null;
  }
  return (
    Array.from(block.children).find(
      (child) =>
        child.getAttribute("data-tour") === DashboardTourAnchor.Sessions
    ) ?? null
  );
}

function createInsightsDataSource(): InsightsDataSource {
  return {
    availableScopes: [InsightsScope.Me],
    availableSections: [
      InsightsSection.Delivery,
      InsightsSection.Utilization,
      InsightsSection.Agents,
    ],
    getTileAvailability: () => ({ state: BranchKpiState.Available }),
    getDelivery: () => Promise.reject(new Error("mocked by hook")),
    getUtilization: () => Promise.reject(new Error("mocked by hook")),
    getAgents: () => Promise.reject(new Error("mocked by hook")),
  };
}

function renderDashboard(emptyStateAction?: ReactNode) {
  return render(
    withDashboardQueryClient(
      <InsightsDataSourceProvider value={createInsightsDataSource()}>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <InsightsOverviewDashboard
            emptyStateAction={emptyStateAction}
            emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
            getSessionHref={() => "/x"}
          />
        </FeatureFlagAdapterProvider>
      </InsightsDataSourceProvider>
    )
  );
}
