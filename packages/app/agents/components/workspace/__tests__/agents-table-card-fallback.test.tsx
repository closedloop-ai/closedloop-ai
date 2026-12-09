import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_AUTHORS_LABEL } from "@repo/app/agents/lib/agent-component-authors";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";

const INVOCATIONS_COLUMN_LABEL = "Invocations";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

function makeComponent(overrides: Partial<AgentComponent>): AgentComponent {
  return {
    id: overrides.id ?? "uuid-default",
    slug: overrides.slug ?? overrides.id ?? "mcp::uuid-default",
    name: overrides.name ?? "acme/refactor-agent",
    kind: overrides.kind ?? AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 128,
    sessions: 12,
    locPerDollar: 2.5,
    trend: [],
    collaborators: ["alice"],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderTable(
  items: AgentComponent[],
  mode: "compact" | "expanded",
  alwaysShowActions?: boolean
): void {
  render(
    <AgentsTable
      alwaysShowActions={alwaysShowActions}
      items={items}
      metricMode={AgentMetricMode.LocPerDollar}
      mode={mode}
      onSort={() => {}}
      sortBy="metric"
      sortDir="desc"
    />,
    { wrapper: AppCoreStoryProviders }
  );
}

describe("AgentsTable card fallback (FEA-3866)", () => {
  it("renders a card per row with the name + type in the header and the columns as a key/value body in compact mode", () => {
    renderTable(
      [
        makeComponent({
          kind: AgentComponentKind.Mcp,
          name: "acme/refactor-agent",
        }),
      ],
      "compact"
    );

    expect(
      screen.getByRole("button", { name: "acme/refactor-agent" })
    ).toBeInTheDocument();

    const typeLabel = screen.getByText("MCP tool");
    const typeWrapper = typeLabel.parentElement;
    expect(typeWrapper).toHaveClass(
      "gap-1.5",
      "font-medium",
      "text-muted-foreground",
      "text-xs"
    );
    expect(typeWrapper?.querySelector("svg")).toHaveClass(
      "size-3.5",
      "shrink-0"
    );

    const authorsLabel = screen.getByText(AGENT_COMPONENT_AUTHORS_LABEL);
    expect(authorsLabel.tagName).toBe("DT");
    const invocationsLabel = screen.getByText(INVOCATIONS_COLUMN_LABEL);
    expect(invocationsLabel.tagName).toBe("DT");
    const invocationsValue = invocationsLabel.nextElementSibling as HTMLElement;
    expect(invocationsValue.tagName).toBe("DD");
    expect(within(invocationsValue).getByText("128")).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Component actions" })
    ).toBeInTheDocument();
  });

  it("renders the grid, not cards, in expanded mode (desktop regression guard)", () => {
    renderTable([makeComponent({})], "expanded");

    expect(screen.getByText(AGENT_COMPONENT_AUTHORS_LABEL)).toBeInTheDocument();
    expect(
      screen.queryByRole("term", { name: INVOCATIONS_COLUMN_LABEL })
    ).not.toBeInTheDocument();
  });
});

describe("AgentsTable alwaysShowActions (FEA-3872)", () => {
  function actionsWrapper(): HTMLElement {
    const button = screen.getByRole("button", { name: "Component actions" });
    return button.parentElement as HTMLElement;
  }

  it("hover-reveals the grid row-actions by default (opacity-0 base)", () => {
    renderTable([makeComponent({})], "expanded");
    expect(actionsWrapper().className).toContain("opacity-0");
  });

  it("always paints the grid row-actions when alwaysShowActions is set (no opacity-0 base)", () => {
    renderTable([makeComponent({})], "expanded", true);
    expect(actionsWrapper().className).not.toContain("opacity-0");
  });
});
