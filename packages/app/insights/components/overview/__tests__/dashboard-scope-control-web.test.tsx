import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { BranchKpiState } from "@repo/api/src/types/branch";
import { InsightsScope, InsightsSection } from "@repo/api/src/types/insights";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "@repo/app/insights/data/insights-data-source";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_DOWNLOAD_DESCRIPTION } from "../../../../onboarding/lib/desktop-download-copy";
import {
  DASHBOARD_SCOPE_LABEL,
  SCOPE_TOGGLE_OPTIONS,
} from "../dashboard-scope-copy";
import { InsightsOverviewDashboard } from "../insights-overview-dashboard";
import { withDashboardQueryClient } from "./dashboard-query-client";
import {
  DEGRADED_RE,
  errored,
  NO_SESSIONS_RE,
  sessions,
  succeeded,
  webAgents,
  webDelivery,
  webUtilization,
} from "./dashboard-suite-fixtures";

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
  DashboardRowContent: ({ row }: { row: { tour: string } }) => (
    <div data-testid={`row-${row.tour}`} />
  ),
}));

vi.mock("@repo/app/agents/components/sessions/synced-sessions-table", () => ({
  SyncedSessionsTable: () => <div data-testid="synced-sessions-table" />,
}));

function createInsightsDataSource(
  availableScopes: readonly InsightsScope[]
): InsightsDataSource {
  return {
    availableScopes: [...availableScopes],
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

function renderDashboard({
  availableScopes,
  scope,
}: {
  availableScopes: readonly InsightsScope[];
  scope?: InsightsScope;
}) {
  return render(
    withDashboardQueryClient(
      <InsightsDataSourceProvider
        value={createInsightsDataSource(availableScopes)}
      >
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <InsightsOverviewDashboard
            emptyStateDescription={DESKTOP_DOWNLOAD_DESCRIPTION}
            getSessionHref={() => "/x"}
            scope={scope}
          />
        </FeatureFlagAdapterProvider>
      </InsightsDataSourceProvider>
    )
  );
}

const scopeControl = () =>
  screen.queryByRole("radiogroup", { name: DASHBOARD_SCOPE_LABEL });

function lastQueriedScopes() {
  return [
    hooks.useDeliveryInsights,
    hooks.useUtilizationInsights,
    hooks.useAgentsInsights,
  ].map((hook) => hook.mock.calls.at(-1)?.[1]);
}

function lastSessionsRead(kind: "recent" | "orgHistory") {
  const wantsCountOnly = kind === "orgHistory";
  return [...hooks.useAgentSessions.mock.calls]
    .reverse()
    .find((call) => Boolean(call[0]?.countOnly) === wantsCountOnly)?.[0];
}

function segmentLabel(scope: InsightsScope) {
  const option = SCOPE_TOGGLE_OPTIONS.find((entry) => entry.value === scope);
  if (!option) {
    throw new Error(`SCOPE_TOGGLE_OPTIONS has no segment for "${scope}".`);
  }
  return option.label;
}

describe("web Dashboard scope control", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    hooks.useDeliveryInsights.mockReturnValue(succeeded(webDelivery));
    hooks.useUtilizationInsights.mockReturnValue(succeeded(webUtilization));
    hooks.useAgentsInsights.mockReturnValue(succeeded(webAgents));
    hooks.useAgentSessions.mockReturnValue(sessions(3));
  });

  it("offers both scopes where the source advertises org", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
      scope: InsightsScope.Org,
    });
    const control = scopeControl();
    expect(control).not.toBeNull();
    expect(
      Array.from(control?.querySelectorAll("button") ?? []).map(
        (button) => button.textContent
      )
    ).toEqual(SCOPE_TOGGLE_OPTIONS.map((option) => option.label));
  });

  it("hides the control when the source advertises only personal scope", () => {
    renderDashboard({ availableScopes: [InsightsScope.Me] });
    expect(scopeControl()).toBeNull();
  });

  it("starts on personal scope the way the route mounts it, with no scope passed", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
    });
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Me,
      InsightsScope.Me,
      InsightsScope.Me,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Self,
    });
  });

  it("starts on a scope the host explicitly seeds", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
      scope: InsightsScope.Org,
    });
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Org,
      InsightsScope.Org,
      InsightsScope.Org,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Organization,
    });
  });

  it("moves the org-wide session read to Organization when the reader picks Org", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
    });
    fireEvent.click(
      screen.getByRole("radio", { name: segmentLabel(InsightsScope.Org) })
    );
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Org,
      InsightsScope.Org,
      InsightsScope.Org,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Organization,
    });
  });

  it("clamps to personal scope when org is not available, whatever the route asked for", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me],
      scope: InsightsScope.Org,
    });
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Me,
      InsightsScope.Me,
      InsightsScope.Me,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Self,
    });
  });

  it("offers the scope control on the empty body, and switching it reads the org", () => {
    hooks.useAgentSessions.mockReturnValue(sessions(0));
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
    });

    expect(screen.getByText(NO_SESSIONS_RE)).toBeInTheDocument();
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Me,
      InsightsScope.Me,
      InsightsScope.Me,
    ]);

    const control = scopeControl();
    expect(control).not.toBeNull();
    expect(
      Array.from(control?.querySelectorAll("button") ?? []).map(
        (button) => button.textContent
      )
    ).toEqual(SCOPE_TOGGLE_OPTIONS.map((option) => option.label));

    fireEvent.click(
      screen.getByRole("radio", { name: segmentLabel(InsightsScope.Org) })
    );
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Org,
      InsightsScope.Org,
      InsightsScope.Org,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Organization,
    });
  });

  it("still hides the control on the empty body when org is not available", () => {
    hooks.useAgentSessions.mockReturnValue(sessions(0));
    renderDashboard({ availableScopes: [InsightsScope.Me] });

    expect(screen.getByText(NO_SESSIONS_RE)).toBeInTheDocument();
    expect(scopeControl()).toBeNull();
  });

  it("offers the scope control on the all-failed body", () => {
    hooks.useDeliveryInsights.mockReturnValue(errored());
    hooks.useUtilizationInsights.mockReturnValue(errored());
    hooks.useAgentsInsights.mockReturnValue(errored());
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
    });

    expect(screen.getByText(DEGRADED_RE)).toBeInTheDocument();
    expect(screen.queryByText(NO_SESSIONS_RE)).toBeNull();
    expect(scopeControl()).not.toBeNull();
  });

  it("re-reads every section, sessions included, once the reader picks Me", () => {
    renderDashboard({
      availableScopes: [InsightsScope.Me, InsightsScope.Org],
      scope: InsightsScope.Org,
    });
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Organization,
    });
    fireEvent.click(
      screen.getByRole("radio", { name: segmentLabel(InsightsScope.Me) })
    );
    expect(lastQueriedScopes()).toEqual([
      InsightsScope.Me,
      InsightsScope.Me,
      InsightsScope.Me,
    ]);
    expect(lastSessionsRead("recent")).toMatchObject({
      viewerScope: AgentSessionViewerScope.Self,
    });
  });
});
