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
import { AGENTS_METRIC_COLUMN_TOOLTIP } from "../agents-table-columns";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const ALIGN_END_CLASS = "ml-auto";
const INVOCATIONS_COUNT = 1234;
const SESSIONS_COUNT = 8;
const VERSIONS_COUNT = 3;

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
    invocations: INVOCATIONS_COUNT,
    sessions: SESSIONS_COUNT,
    versionCount: VERSIONS_COUNT,
    locPerDollar: 2.5,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderTable({
  mode = "expanded",
  items = [makeComponent()],
}: {
  mode?: "compact" | "expanded";
  items?: AgentComponent[];
} = {}) {
  return render(
    <AppCoreStoryProviders enabledFlags={[]}>
      <AgentsTable
        items={items}
        metricMode={AgentMetricMode.LocPerDollar}
        mode={mode}
        onSort={vi.fn()}
        sortBy="name"
        sortDir="asc"
      />
    </AppCoreStoryProviders>
  );
}

function countCell(formatted: string): HTMLElement {
  return screen.getByText(formatted);
}

function columnHeader(container: HTMLElement, columnId: string): HTMLElement {
  const header = container.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${columnId}"]`
  );
  if (!header) {
    throw new Error(`no column header rendered for "${columnId}"`);
  }
  return header;
}

const COUNT_COLUMN_IDS = ["invocations", "sessions", "versions"];

function headerLabel(header: HTMLElement): HTMLElement {
  const label = header.querySelector<HTMLElement>("span");
  if (!label) {
    throw new Error(`header "${header.dataset.columnId}" rendered no label`);
  }
  return label;
}

function labelResolvesToEndAligned(header: HTMLElement): boolean {
  const label = headerLabel(header);
  let node: HTMLElement | null = label;
  let growsIntoFreeSpace = false;
  while (node && node !== header.parentElement) {
    if (node !== label && node.classList.contains("justify-end")) {
      return !growsIntoFreeSpace;
    }
    if (node.classList.contains("flex-1") || node.classList.contains("grow")) {
      growsIntoFreeSpace = true;
    }
    node = node.parentElement;
  }
  return false;
}

function emptyValueGlyphs(): HTMLElement[] {
  return screen.getAllByText("—");
}

const METRIC_COLUMN_ID = "metric";

function columnGlyphs(columnIds: readonly string[]): HTMLElement[] {
  return emptyValueGlyphs().filter((glyph) => {
    const columnId = glyph
      .closest("[data-column-id]")
      ?.getAttribute("data-column-id");
    return columnId != null && columnIds.includes(columnId);
  });
}

function metricGlyph(): HTMLElement {
  const [glyph] = columnGlyphs([METRIC_COLUMN_ID]);
  if (!glyph) {
    throw new Error("no unavailable dash rendered in the Metric column");
  }
  return glyph;
}

function allUnavailableRows(): AgentComponent[] {
  return [
    makeComponent(),
    makeComponent({
      id: "uuid-empty",
      slug: "subagent::uuid-empty",
      name: "acme/never-run-agent",
      invocations: null,
      sessions: null,
      versionCount: undefined,
      locPerDollar: null,
    }),
  ];
}

describe("Agents count-column alignment (ISS-4973)", () => {
  it("right-aligns all three count VALUES on the grid", () => {
    renderTable();

    expect(isEndAlignedInItsCell(countCell("1,234"))).toBe(true);
    expect(isEndAlignedInItsCell(countCell(String(SESSIONS_COUNT)))).toBe(true);
    expect(screen.getByTestId("agent-version-count")).toHaveClass(
      ALIGN_END_CLASS
    );
  });

  it("right-aligns all three count HEADERS", () => {
    const { container } = renderTable();

    for (const columnId of COUNT_COLUMN_IDS) {
      expect(labelResolvesToEndAligned(columnHeader(container, columnId))).toBe(
        true
      );
    }
    expect(labelResolvesToEndAligned(columnHeader(container, "harness"))).toBe(
      false
    );
  });

  it("puts the alignment on the SORT BUTTON for a sortable count header", () => {
    const { container } = renderTable();

    const sortableLabelParent = headerLabel(
      columnHeader(container, "invocations")
    ).parentElement;
    expect(sortableLabelParent?.tagName).toBe("BUTTON");
    expect(sortableLabelParent?.classList.contains("flex-1")).toBe(false);

    const staticHeader = columnHeader(container, "versions");
    expect(headerLabel(staticHeader).parentElement).toBe(staticHeader);
    expect(labelResolvesToEndAligned(staticHeader)).toBe(true);
  });

  it("leads the label with the caret and help icon on a right-aligned header", () => {
    const { container } = renderTable();

    const sortButton = headerLabel(
      columnHeader(container, "invocations")
    ).parentElement;
    if (!sortButton) {
      throw new Error("sortable header rendered no button around its label");
    }
    expect(sortButton.lastElementChild).toBe(headerLabel(sortButton));

    const leftAlignedButton = headerLabel(
      columnHeader(container, "harness")
    ).parentElement;
    expect(leftAlignedButton?.firstElementChild).toBe(
      headerLabel(columnHeader(container, "harness"))
    );
  });

  it("keeps the narrow card's inline layout", () => {
    renderTable({ mode: "compact" });

    expect(countCell("1,234")).not.toHaveClass(ALIGN_END_CLASS);
    expect(countCell(String(SESSIONS_COUNT))).not.toHaveClass(ALIGN_END_CLASS);
    expect(screen.getByTestId("agent-version-count")).not.toHaveClass(
      ALIGN_END_CLASS
    );
  });

  it("still renders the unavailable em-dash rather than an aligned zero", () => {
    renderTable({
      items: [makeComponent({ invocations: null, sessions: null })],
    });

    expect(emptyValueGlyphs().length).toBeGreaterThan(0);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("right-aligns the unavailable DASH under the three COUNT columns", () => {
    renderTable({ items: allUnavailableRows() });

    const dashes = columnGlyphs(COUNT_COLUMN_IDS);
    expect(dashes).toHaveLength(COUNT_COLUMN_IDS.length);
    for (const dash of dashes) {
      expect(isEndAlignedInItsCell(dash)).toBe(true);
    }
  });

  it("right-aligns the unavailable METRIC dash alongside its own column", () => {
    const { container } = renderTable({ items: allUnavailableRows() });

    expect(metricGlyph()).toHaveClass(ALIGN_END_CLASS);
    expect(
      labelResolvesToEndAligned(columnHeader(container, METRIC_COLUMN_ID))
    ).toBe(true);
  });

  it("leaves the unavailable dash inline on the narrow card", () => {
    renderTable({
      mode: "compact",
      items: [makeComponent({ invocations: null, sessions: null })],
    });

    for (const dash of emptyValueGlyphs()) {
      expect(dash).not.toHaveClass(ALIGN_END_CLASS);
    }
  });

  it("renders the unavailable dash at the full muted token, not translucent", () => {
    renderTable({
      items: [makeComponent({ invocations: null, sessions: null })],
    });

    for (const dash of columnGlyphs([...COUNT_COLUMN_IDS, METRIC_COLUMN_ID])) {
      expect(dash).toHaveClass("text-muted-foreground");
      expect(dash.className).not.toContain("text-muted-foreground/");
    }
  });

  it("uses the shared label tooltip at the full muted token", () => {
    const { container } = renderTable();

    const header = columnHeader(container, METRIC_COLUMN_ID);
    const label = headerLabel(header);
    expect(label).toHaveAttribute("data-slot", "tooltip-trigger");
    expect(label).toHaveClass("text-muted-foreground");
    expect(label.className).not.toContain("text-muted-foreground/");
    expect(header).toHaveTextContent(AGENTS_METRIC_COLUMN_TOOLTIP);
  });

  it("names the Metric column's real population, not a merged one", () => {
    const { container } = renderTable();

    const tooltip = columnHeader(container, METRIC_COLUMN_ID).querySelector(
      '[data-testid="tooltip-content"]'
    );
    expect(tooltip).not.toBeNull();
    expect(tooltip).toHaveTextContent("Lines changed per dollar");
    expect(tooltip?.textContent).not.toContain("merged");
  });

  it("renders the four right-flush numeric columns as one contiguous block", () => {
    const { container } = renderTable();

    const renderedIds = [
      ...container.querySelectorAll<HTMLElement>(
        '[role="columnheader"][data-column-id]'
      ),
    ].map((header) => header.dataset.columnId);

    const numericBlock = [METRIC_COLUMN_ID, ...COUNT_COLUMN_IDS];
    for (const columnId of numericBlock) {
      expect(renderedIds).toContain(columnId);
    }

    const positions = numericBlock.map((columnId) =>
      renderedIds.indexOf(columnId)
    );
    expect(positions).toEqual(
      positions.map((_value, offset) => positions[0] + offset)
    );
  });
});

function isEndAlignedInItsCell(value: HTMLElement): boolean {
  const aligned = value.closest(`.${ALIGN_END_CLASS}`);
  const cell = value.closest("[data-column-id]");
  return aligned !== null && cell?.contains(aligned) === true;
}
