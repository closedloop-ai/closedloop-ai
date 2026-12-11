import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { SESSION_MESH_V1_FEATURE_FLAG_KEY } from "@repo/api/src/types/session-mesh-flag";
import type { SessionMeshImpactSummary } from "@repo/api/src/types/session-mesh-impact";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { render as renderWithNav } from "@repo/app/shared/test-fixtures/render-with-nav";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  type InsightsDataSource,
  InsightsDataSourceProvider,
} from "../../../data/insights-data-source";
import { sessionMeshImpactFixture } from "../session-mesh-impact.fixture";
import {
  SessionMeshImpactCard,
  SessionMeshImpactRow,
} from "../session-mesh-impact-row";

describe("SessionMeshImpactRow", () => {
  it.each([
    { enabled: false, resolved: true },
    { enabled: true, resolved: false },
  ])("makes no summary read for closed gate %j", async (gate) => {
    const read = vi.fn().mockResolvedValue(sessionMeshImpactFixture());
    render(rowTree(read, gate));
    expect(screen.queryByRole("region", { name: "Session Mesh" })).toBeNull();
    await Promise.resolve();
    expect(read).not.toHaveBeenCalled();
  });

  it("uses one bounded summary read and renders distinct metric units", async () => {
    const read = vi.fn().mockResolvedValue(sessionMeshImpactFixture());
    render(rowTree(read));
    await screen.findByText("$2.40");
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(InsightsScope.Org, InsightsPeriod.Week);
    expect(metricValue("Total messages")).toBe("71");
    expect(metricValue("Collisions detected")).toBe("28");
    expect(metricValue("Estimated saved work")).toBe("120,000 tokens");
    expect(metricValue("Reported resolutions")).toBe("3");
    expect(metricValue("Target conflicts")).toBe("4");
    expect(metricValue("Estimated conflicts saved")).toBe("1");
    expect(screen.getByRole("link", { name: "Insights" })).toHaveAttribute(
      "href",
      "/test-org/insights"
    );
  });

  it("keeps the metric labels while a real summary query is pending", async () => {
    let finish: ((report: SessionMeshImpactSummary) => void) | undefined;
    const read = vi.fn(
      () =>
        new Promise<SessionMeshImpactSummary>((resolve) => {
          finish = resolve;
        })
    );
    render(rowTree(read));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Estimated saved work")).toBeInTheDocument();
    expect(screen.queryByText("$2.40")).toBeNull();
    if (!finish) {
      throw new Error("Summary query did not start");
    }
    finish(sessionMeshImpactFixture());
    await screen.findByText("$2.40");
  });

  it("does not show a previous organization's cached values after identity changes", async () => {
    const read = vi.fn().mockResolvedValueOnce(sessionMeshImpactFixture());
    const queryClient = createTestQueryClient();
    const Wrapper = createWrapperWithClient(queryClient);
    const tree = (orgId: string) => (
      <Wrapper>{rowTree(read, undefined, orgId, false)}</Wrapper>
    );
    const view = render(tree("org-a"));
    await screen.findByText("$2.40");
    read.mockImplementation(() => new Promise(() => undefined));
    view.rerender(tree("org-b"));
    expect(screen.queryByText("$2.40")).toBeNull();
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  });

  it("does not request cloud data for a signed-out identity", () => {
    const read = vi.fn().mockResolvedValue(sessionMeshImpactFixture());
    render(rowTree(read, undefined, null));
    expect(
      screen.getByText("Session Mesh insights unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("uses the existing unavailable state when an older adapter omits the read", () => {
    render(rowTree(undefined));
    expect(
      screen.getByText("Session Mesh insights unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("reads the new scope and range without showing the previous key's values", async () => {
    const first = sessionMeshImpactFixture();
    const second = sessionMeshImpactFixture();
    second.scope = { kind: InsightsScope.Me };
    second.metrics.messages.value = 96;
    const read = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const Wrapper = createWrapperWithClient(createTestQueryClient());
    const view = render(
      <Wrapper>{rowTree(read, undefined, "org-a", false)}</Wrapper>
    );
    await screen.findByText("$2.40");
    view.rerender(
      <Wrapper>
        {rowTree(read, undefined, "org-a", false, {
          scope: InsightsScope.Me,
          period: InsightsPeriod.Month,
        })}
      </Wrapper>
    );
    await screen.findByText("96");
    expect(read).toHaveBeenLastCalledWith(
      InsightsScope.Me,
      InsightsPeriod.Month
    );
    expect(metricValue("Total messages")).toBe("96");
  });

  it("retains measured zero while missing pricing remains unknown", () => {
    const report = sessionMeshImpactFixture();
    report.metrics.messages.value = 0;
    report.metrics.estimatedAvoidedCostUsd = {
      value: null,
      observations: 2,
      completeObservations: 1,
    };
    renderWithNav(
      <SessionMeshImpactCard data={report} isError={false} isLoading={false} />
    );
    expect(metricValue("Total messages")).toBe("0");
    expect(metricValue("Estimated cost saved")).toBe(METRIC_CARD_NO_DATA_LABEL);
    expect(screen.queryByText("$0.00")).toBeNull();
    const costEvidence = screen.getByText("Estimated cost saved", {
      selector: "dt",
    }).parentElement;
    expect(costEvidence).not.toBeNull();
    expect(costEvidence?.textContent).toContain("1 / 2 complete observations");
  });

  it("discloses stale values and keeps failure and retry inside the row", async () => {
    const retry = vi.fn();
    renderWithNav(
      <SessionMeshImpactCard
        data={sessionMeshImpactFixture()}
        isError
        isLoading={false}
        onRetry={retry}
      />
    );
    expect(
      screen.getByText("Showing previously loaded data")
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByText("$2.40")).toBeInTheDocument();
  });
});

function metricValue(label: string) {
  const container = screen.getByRole("group", { name: label });
  return within(container).getByTitle((title) => title.length > 0).textContent;
}

function rowTree(
  read: InsightsDataSource["getSessionMeshImpact"],
  gate = { enabled: true, resolved: true },
  orgId: string | null = "org-a",
  withQuery = true,
  selection: { scope: InsightsScope; period: InsightsPeriod } = {
    scope: InsightsScope.Org,
    period: InsightsPeriod.Week,
  }
) {
  const source: InsightsDataSource = {
    availableScopes: [InsightsScope.Me, InsightsScope.Org],
    availableSections: [],
    getAgents: () => {
      throw new Error("Unexpected section read");
    },
    getDelivery: () => {
      throw new Error("Unexpected section read");
    },
    getUtilization: () => {
      throw new Error("Unexpected section read");
    },
    getSessionMeshImpact: read,
  };
  const nav = createMemoryNavigation({ orgSlug: "test-org" });
  const tree = (
    <NavigationProvider adapter={nav.adapter}>
      <AuthAdapterProvider adapter={createStaticAuthAdapter({ orgId })}>
        <FeatureFlagAdapterProvider
          adapter={{
            useFeatureFlagEnabled: (key) =>
              key === SESSION_MESH_V1_FEATURE_FLAG_KEY && gate.enabled,
            useFeatureFlagResolved: () => gate.resolved,
          }}
        >
          <InsightsDataSourceProvider value={source}>
            <SessionMeshImpactRow {...selection} />
          </InsightsDataSourceProvider>
        </FeatureFlagAdapterProvider>
      </AuthAdapterProvider>
    </NavigationProvider>
  );
  if (!withQuery) {
    return tree;
  }
  const Wrapper = createWrapperWithClient(createTestQueryClient());
  return <Wrapper>{tree}</Wrapper>;
}
