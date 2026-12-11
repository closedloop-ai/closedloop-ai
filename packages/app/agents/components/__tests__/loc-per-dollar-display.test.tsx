import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { MERGED_LOC_PER_DOLLAR_LABEL as LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { SessionsSummaryCards } from "../sessions/sessions-summary-cards";
import { AgentsTable } from "../workspace/agents-table";

const SUB_THRESHOLD_LOC_PER_DOLLAR = 0.0088;
const WHOLE_LOC_PER_DOLLAR = 12;

function makeComponent(
  id: string,
  locPerDollar: number | null
): AgentComponent {
  return {
    id,
    slug: `mcp::${id}`,
    name: `Component ${id}`,
    kind: AgentComponentKind.Mcp,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 10,
    sessions: 3,
    locPerDollar,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
  };
}

function renderMetricColumn(items: AgentComponent[]) {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentsTable
        items={items}
        metricMode={AgentMetricMode.LocPerDollar}
        onSort={vi.fn()}
        sortBy="metric"
        sortDir="desc"
      />
    </AppCoreStoryProviders>
  );
}

function mergedUsageFixture(): AgentSessionUsageSummary {
  return {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions: 12,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 42,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 42,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
    mergedPrCount: 7,
    mergedLocPerDollar: 3.5,
  };
}

function renderSummaryCards() {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <SessionsSummaryCards isLoading={false} usage={mergedUsageFixture()} />
    </AppCoreStoryProviders>
  );
}

describe("Agents Metric column precision (ISS-4866 item 2)", () => {
  it("renders one fixed precision across the column", () => {
    renderMetricColumn([
      makeComponent("uuid-whole", WHOLE_LOC_PER_DOLLAR),
      makeComponent("uuid-small", SUB_THRESHOLD_LOC_PER_DOLLAR),
    ]);

    expect(screen.getByText("12.00")).toBeInTheDocument();
    expect(screen.getByText("< 0.01")).toBeInTheDocument();
  });

  it("never floors a real sub-threshold value to a fabricated 0.00", () => {
    renderMetricColumn([
      makeComponent("uuid-small", SUB_THRESHOLD_LOC_PER_DOLLAR),
    ]);

    expect(screen.getByText("< 0.01")).toBeInTheDocument();
    expect(screen.queryByText("0.00")).not.toBeInTheDocument();
  });

  it("never renders the ADAPTIVE per-value precision the column replaced", () => {
    renderMetricColumn([
      makeComponent("uuid-whole", WHOLE_LOC_PER_DOLLAR),
      makeComponent("uuid-small", SUB_THRESHOLD_LOC_PER_DOLLAR),
    ]);

    expect(screen.queryByText("12", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText("0.0088")).not.toBeInTheDocument();
  });

  it("still separates an unavailable metric from every real value", () => {
    renderMetricColumn([makeComponent("uuid-none", null)]);

    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.queryByText("0.00")).not.toBeInTheDocument();
  });
});

describe("Sessions LOC/$ card label (ISS-9964)", () => {
  it("renders the one surviving unit label", () => {
    renderSummaryCards();

    expect(
      screen.getByText(LOC_PER_DOLLAR_LABEL, { exact: true })
    ).toBeInTheDocument();
  });
});
