import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

function makeComponent(
  overrides: Partial<AgentComponent> = {}
): AgentComponent {
  return {
    id: "uuid-default",
    slug: "subagent::uuid-default",
    name: "acme/refactor-agent",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 1234,
    sessions: 8,
    versionCount: 3,
    locPerDollar: 2.5,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderTable({ item = makeComponent() }: { item?: AgentComponent }) {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentsTable
        items={[item]}
        metricMode={AgentMetricMode.LocPerDollar}
        mode="expanded"
        onSort={vi.fn()}
        sortBy="name"
        sortDir="asc"
      />
    </AppCoreStoryProviders>
  );
}

describe("Agents catalog count columns (ISS-6384)", () => {
  it("renders a true zero as the named empty value", () => {
    renderTable({
      item: makeComponent({ invocations: 0, sessions: 0 }),
    });

    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.getByText("No invocations")).toBeInTheDocument();
    expect(screen.getByText("No sessions")).toBeInTheDocument();
  });

  it("tells an unknown count apart from a zero one", () => {
    const item = makeComponent({ invocations: null, sessions: 0 });
    renderTable({ item });

    expect(screen.getByText("invocations unavailable")).toBeInTheDocument();
    expect(screen.getByText("No sessions")).toBeInTheDocument();
    expect(screen.queryByText("No invocations")).not.toBeInTheDocument();
    expect(screen.queryByText("sessions unavailable")).not.toBeInTheDocument();
  });

  it("keeps grouped digits when a real count renders", () => {
    renderTable({
      item: makeComponent({ invocations: 1234 }),
    });

    expect(screen.getByText("1,234")).toBeInTheDocument();
  });

  it("names a count of one in the singular", () => {
    renderTable({
      item: makeComponent({ invocations: 1, sessions: 1 }),
    });

    expect(screen.getByText("1 invocation")).toBeInTheDocument();
    expect(screen.getByText("1 session")).toBeInTheDocument();
  });
});
