import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";

const RE_COLUMN_OPTIONS = /^.+ column options$/;

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const LONG_MCP_NAME = "mcp__closedloop__create-document-version";

function makeComponent(overrides: Partial<AgentComponent>): AgentComponent {
  return {
    id: overrides.id ?? "uuid-default",
    slug: overrides.slug ?? overrides.id ?? "mcp::uuid-default",
    name: overrides.name ?? "Default Component",
    kind: overrides.kind ?? AgentComponentKind.Mcp,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 10,
    sessions: 3,
    locPerDollar: 2.5,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderTable(items: AgentComponent[], getComponentHref?: boolean) {
  return render(
    <AgentsTable
      getComponentHref={
        getComponentHref
          ? (item) => `/agents/${encodeURIComponent(item.id)}`
          : undefined
      }
      items={items}
      metricMode={AgentMetricMode.LocPerDollar}
      onSort={() => {}}
      sortBy="name"
      sortDir="asc"
    />,
    { wrapper: AppCoreStoryProviders }
  );
}

function nameTooltipContent(): HTMLElement {
  const match = screen
    .getAllByTestId("tooltip-content")
    .find((node) => node.textContent?.includes(LONG_MCP_NAME));
  if (!match) {
    throw new Error("no tooltip content rendered carrying the component name");
  }
  return match;
}

describe("AgentsTable name lead — FEA-3775 overflow", () => {
  it("truncates a long mcp__ name inside the lead cell", () => {
    renderTable(
      [makeComponent({ id: "uuid-mcp-1", name: LONG_MCP_NAME })],
      true
    );

    const link = screen.getByRole("link", { name: LONG_MCP_NAME });
    expect(link.className).toContain("truncate");
    expect(link.className).toContain("min-w-0");
    expect(link.className).toContain("block");
  });

  it("exposes the full name via the design-system tooltip (accessible on focus)", () => {
    renderTable(
      [makeComponent({ id: "uuid-mcp-2", name: LONG_MCP_NAME })],
      true
    );

    expect(nameTooltipContent()).toHaveTextContent(LONG_MCP_NAME);
  });

  it("keeps the Type value in its own column, un-overlapped by the name", () => {
    renderTable(
      [makeComponent({ id: "uuid-mcp-3", name: LONG_MCP_NAME })],
      true
    );

    expect(screen.getByText("MCP tool")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: LONG_MCP_NAME });
    const row = link.closest<HTMLElement>(".group.grid");
    expect(row).not.toBeNull();
    expect(row?.style.gridTemplateColumns).toContain("96px");
    expect(row?.querySelector('[data-column-id="type"]')).not.toBeNull();
  });

  it("renders the centralized Type label treatment in the expanded grid", () => {
    renderTable([
      makeComponent({
        id: "uuid-skill-type",
        kind: AgentComponentKind.Skill,
        name: "Skill Component",
      }),
    ]);

    const name = screen.getByRole("button", { name: "Skill Component" });
    const row = name.closest<HTMLElement>(".group.grid");
    const typeCell = row?.querySelector<HTMLElement>('[data-column-id="type"]');

    expect(typeCell).toHaveTextContent("Skill");
  });

  it("truncates even when no href is supplied, with a keyboard-focusable trigger", () => {
    renderTable(
      [makeComponent({ id: "uuid-mcp-4", name: LONG_MCP_NAME })],
      false
    );

    expect(
      screen.queryByRole("link", { name: LONG_MCP_NAME })
    ).not.toBeInTheDocument();
    const trigger =
      nameTooltipContent().parentElement?.querySelector<HTMLElement>(
        '[data-slot="tooltip-trigger"]'
      );
    expect(trigger).not.toBeNull();
    expect(trigger).toHaveTextContent(LONG_MCP_NAME);
    expect(trigger?.tagName).toBe("BUTTON");
    expect(trigger?.tabIndex).not.toBe(-1);
    expect(trigger?.className).toContain("truncate");
    expect(trigger?.className).toContain("min-w-0");
    expect(nameTooltipContent()).toHaveTextContent(LONG_MCP_NAME);
  });
});

describe("AgentsTable name lead navigation — FEA-4018", () => {
  it("renders the name as a link to the per-component detail href", () => {
    render(
      <AgentsTable
        getComponentHref={(item) => `/agents/${encodeURIComponent(item.slug)}`}
        items={[
          makeComponent({ id: "nav-1", slug: "mcp::nav-1", name: "My Agent" }),
        ]}
        metricMode={AgentMetricMode.LocPerDollar}
        onSort={() => {}}
        sortBy="name"
        sortDir="asc"
      />,
      { wrapper: AppCoreStoryProviders }
    );

    const link = screen.getByRole("link", { name: "My Agent" });
    expect(link).toHaveAttribute("href", "/agents/mcp%3A%3Anav-1");
  });

  it("drives the navigation adapter when the name is clicked (not a raw anchor)", () => {
    const nav = createMemoryNavigation({ initialPath: "/agents" });
    render(
      <NavigationProvider adapter={nav.adapter}>
        <AgentsTable
          getComponentHref={(item) =>
            `/agents/${encodeURIComponent(item.slug)}`
          }
          items={[
            makeComponent({
              id: "nav-2",
              slug: "mcp::nav-2",
              name: "My Agent",
            }),
          ]}
          metricMode={AgentMetricMode.LocPerDollar}
          onSort={() => {}}
          sortBy="name"
          sortDir="asc"
        />
      </NavigationProvider>
    );

    fireEvent.click(screen.getByRole("link", { name: "My Agent" }));

    expect(nav.getCurrentHref()).toBe("/agents/mcp%3A%3Anav-2");
    expect(nav.getHistory()).toContain("/agents/mcp%3A%3Anav-2");
  });
});

describe("AgentsTable low-variance collapse — FEA-3968", () => {
  it("renders the Type as a plain colored label, not a filled badge", () => {
    renderTable([
      makeComponent({ id: "t1", name: "one", kind: AgentComponentKind.Tool }),
      makeComponent({
        id: "t2",
        name: "two",
        kind: AgentComponentKind.Command,
      }),
    ]);
    const label = screen.getByText("Tool");
    expect(label.className).toContain("truncate");
    expect(label.className).not.toContain("rounded-full");
  });

  it("keeps the Type column even when every visible row is the same kind", () => {
    renderTable([
      makeComponent({ id: "t1", name: "one", kind: AgentComponentKind.Tool }),
      makeComponent({ id: "t2", name: "two", kind: AgentComponentKind.Tool }),
    ]);
    expect(screen.getByRole("button", { name: "Type" })).toBeInTheDocument();
    expect(screen.getAllByText("Tool").length).toBeGreaterThan(0);
  });

  it("keeps the Harness column and its value cells when every visible row shares one harness", () => {
    renderTable([
      makeComponent({
        id: "h1",
        name: "one",
        kind: AgentComponentKind.Tool,
        harness: Harness.Claude,
      }),
      makeComponent({
        id: "h2",
        name: "two",
        kind: AgentComponentKind.Command,
        harness: Harness.Claude,
      }),
    ]);
    const header = screen.getByRole("button", { name: "Harness" });
    expect(header).toBeInTheDocument();
    const harnessCells = document.querySelectorAll<HTMLElement>(
      '.group.grid [data-column-id="harness"]'
    );
    expect(harnessCells.length).toBe(2);
    for (const cell of harnessCells) {
      expect(cell).toHaveTextContent("Claude");
    }
    const row = harnessCells[0].closest<HTMLElement>(".group.grid");
    expect(row?.style.gridTemplateColumns).toContain("120px");
  });

  it("keeps the Source column when every visible row shares one source", () => {
    renderTable([
      makeComponent({
        id: "src1",
        name: "one",
        kind: AgentComponentKind.Tool,
        sourceType: SourceType.Repo,
        source: "repo-a",
      }),
      makeComponent({
        id: "src2",
        name: "two",
        kind: AgentComponentKind.Command,
        sourceType: SourceType.Repo,
        source: "repo-a",
      }),
    ]);
    expect(screen.getByRole("button", { name: "Source" })).toBeInTheDocument();
  });

  it("keeps the Type column when the kind varies across rows", () => {
    renderTable([
      makeComponent({ id: "t1", name: "one", kind: AgentComponentKind.Tool }),
      makeComponent({
        id: "t2",
        name: "two",
        kind: AgentComponentKind.Command,
      }),
    ]);
    expect(screen.getByRole("button", { name: "Type" })).toBeInTheDocument();
    expect(screen.getByText("Tool")).toBeInTheDocument();
    expect(screen.getByText("Command")).toBeInTheDocument();
  });

  it("keeps a uniform metric column — an all-zero LOC / $ is an answer, not an absence", () => {
    renderTable([
      makeComponent({
        id: "m1",
        name: "one",
        kind: AgentComponentKind.Tool,
        locPerDollar: 0,
      }),
      makeComponent({
        id: "m2",
        name: "two",
        kind: AgentComponentKind.Command,
        locPerDollar: 0,
      }),
    ]);
    expect(
      screen.getByRole("columnheader", { name: "LOC / $" })
    ).toBeInTheDocument();
  });

  it("never collapses the active sort column even when it is constant", () => {
    render(
      <AgentsTable
        items={[
          makeComponent({
            id: "s1",
            name: "one",
            kind: AgentComponentKind.Tool,
          }),
          makeComponent({
            id: "s2",
            name: "two",
            kind: AgentComponentKind.Tool,
          }),
        ]}
        metricMode={AgentMetricMode.LocPerDollar}
        onSort={() => {}}
        sortBy="type"
        sortDir="asc"
      />,
      { wrapper: AppCoreStoryProviders }
    );
    expect(screen.getByRole("button", { name: "Type" })).toBeInTheDocument();
  });
});

describe("AgentsTable column reorder — FEA-4021", () => {
  const rowA = makeComponent({
    id: "r-a",
    name: "alpha",
    kind: AgentComponentKind.Tool,
    source: "repo-a",
    harness: Harness.Claude,
  });
  const rowB = makeComponent({
    id: "r-b",
    name: "beta",
    kind: AgentComponentKind.Command,
    source: "repo-b",
    harness: Harness.Codex,
  });

  function renderReorderable(
    onColumnOrderChange: (order: string[]) => void,
    columnOrder?: string[]
  ) {
    return render(
      <AgentsTable
        columnOrder={columnOrder}
        items={[rowA, rowB]}
        metricMode={AgentMetricMode.LocPerDollar}
        onColumnOrderChange={onColumnOrderChange}
        onSort={() => {}}
        sortBy="name"
        sortDir="asc"
      />,
      { wrapper: AppCoreStoryProviders }
    );
  }

  it("renders shared column menus for reorderable data columns, never Actions", () => {
    renderReorderable(() => {});
    expect(
      screen.getByRole("button", { name: "Type column options" })
    ).toBeInTheDocument();
    const handles = screen.getAllByRole("button", { name: RE_COLUMN_OPTIONS });
    expect(handles.length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Actions column options" })
    ).toBeNull();
  });

  it("emits a new column order through the shared keyboard move menu", async () => {
    const emitted: string[][] = [];
    renderReorderable((order) => {
      emitted.push(order);
    });
    await moveTypeRight();
    expect(emitted).toHaveLength(1);
    expect(emitted[0].slice(0, 2)).toEqual(["collaborators", "type"]);
  });

  it("keeps a hidden column in the emitted order when the visible subset is reordered", async () => {
    const emitted: string[][] = [];
    render(
      <AgentsTable
        items={[rowA, rowB]}
        metricMode={AgentMetricMode.LocPerDollar}
        onColumnOrderChange={(order) => emitted.push(order)}
        onSort={() => {}}
        sortBy="name"
        sortDir="asc"
        visibleColumns={
          new Set([
            "type",
            "collaborators",
            "source",
            "harness",
            "invocations",
            "sessions",
          ])
        }
      />,
      { wrapper: AppCoreStoryProviders }
    );
    await moveTypeRight();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain("metric");
    expect(emitted[0].indexOf("metric")).toBe(
      emitted[0].indexOf("invocations") - 1
    );
    expect(emitted[0].indexOf("collaborators")).toBeLessThan(
      emitted[0].indexOf("type")
    );
  });

  it("renders data columns in the persisted order (metric before type)", () => {
    renderReorderable(() => {}, ["metric", "type"]);
    const headerEl = screen.getByText("Component").closest("div.grid");
    expect(headerEl).not.toBeNull();
    const cells = [
      ...(headerEl as Element).querySelectorAll("[data-column-id]"),
    ].map((cell) => cell.getAttribute("data-column-id"));
    expect(cells).toContain("metric");
    expect(cells).toContain("type");
    expect(cells.indexOf("metric")).toBeLessThan(cells.indexOf("type"));
  });
});

describe("AgentsTable Versions column — FEA-4267 collapsed-family count", () => {
  it("renders the count in its own column at value scale for a prompt-kind family", () => {
    renderTable([
      makeComponent({
        id: "fam-multi",
        name: "cl-produce",
        kind: AgentComponentKind.Subagent,
        versionCount: 5,
      }),
    ]);

    expect(screen.getByText("Versions")).toBeInTheDocument();
    const signal = screen.getByTestId("agent-version-count");
    expect(signal).toHaveTextContent("5");
    expect(signal.className).toContain("text-sm");
    expect(signal.className).toContain("text-muted-foreground");
    expect(signal.className).not.toContain("text-xs");
  });

  it("hides the count for a multi-version family whose kind has no version dropdown", () => {
    renderTable([
      makeComponent({
        id: "mcp-fam",
        name: "mcp-family",
        kind: AgentComponentKind.Mcp,
        versionCount: 5,
      }),
    ]);

    expect(screen.queryByTestId("agent-version-count")).toBeNull();
    expect(screen.queryByText("Versions")).toBeNull();
  });

  it("drops the Versions column entirely when no visible row is a family", () => {
    renderTable([
      makeComponent({
        id: "single",
        name: "solo-skill",
        kind: AgentComponentKind.Skill,
      }),
    ]);

    expect(screen.queryByTestId("agent-version-count")).toBeNull();
    expect(screen.queryByText("Versions")).toBeNull();
  });

  it("omits the count when versionCount is 1 (single version)", () => {
    renderTable([
      makeComponent({
        id: "one",
        name: "one-version",
        kind: AgentComponentKind.Command,
        versionCount: 1,
      }),
    ]);

    expect(screen.queryByTestId("agent-version-count")).toBeNull();
    expect(screen.queryByText("Versions")).toBeNull();
  });

  it("shows the count for a qualifying row even when a non-qualifying family shares the page", () => {
    renderTable([
      makeComponent({
        id: "sub-fam",
        name: "cl-produce",
        kind: AgentComponentKind.Subagent,
        versionCount: 4,
      }),
      makeComponent({
        id: "mcp-fam",
        name: "mcp-family",
        kind: AgentComponentKind.Mcp,
        versionCount: 9,
      }),
    ]);

    expect(screen.getByText("Versions")).toBeInTheDocument();
    const signals = screen.getAllByTestId("agent-version-count");
    expect(signals).toHaveLength(1);
    expect(signals[0]).toHaveTextContent("4");
  });
});

async function moveTypeRight() {
  const user = userEvent.setup();
  act(() =>
    screen.getByRole("button", { name: "Type column options" }).focus()
  );
  await user.keyboard("{Enter}");
  const moveMenu = await screen.findByRole("menuitem", { name: "Move column" });
  act(() => moveMenu.focus());
  await user.keyboard("{ArrowRight}");
  const move = await screen.findByRole("menuitem", { name: "Move right" });
  act(() => move.focus());
  await user.keyboard("{Enter}");
}
