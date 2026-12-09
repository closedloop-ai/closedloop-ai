import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";
import { AGENTS_METRIC_COLUMN_TOOLTIP } from "../agents-table-columns";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const TONE_PALETTE_FAMILIES = ["emerald", "amber", "rose"] as const;

const CATALOG_LOC_PER_DOLLAR = 2.5;
const CATALOG_LOC_PER_DOLLAR_TEXT = "2.50";

const EMPTY_VALUE_GLYPH = "—";
const ALIGN_END_CLASS = "ml-auto";
const METRIC_COLUMN_ID = "metric";

const STATED_BASELINE_COMPARISON = /\bvs\b\s*[\d.]/i;

const RETIRED_BASELINE_TEXT = "4.1";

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
    invocations: 12,
    sessions: 3,
    versionCount: 2,
    locPerDollar: CATALOG_LOC_PER_DOLLAR,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderTable({
  items = [makeComponent()],
  mode = "expanded",
}: {
  items?: AgentComponent[];
  mode?: "compact" | "expanded";
} = {}) {
  return render(
    <AppCoreStoryProviders>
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

function hasToneClass(cell: HTMLElement): boolean {
  const nodes = [cell, ...cell.querySelectorAll<HTMLElement>("*")];
  return nodes.some((node) => {
    const className = node.getAttribute("class") ?? "";
    return TONE_PALETTE_FAMILIES.some((family) => className.includes(family));
  });
}

function metricCell(
  container: HTMLElement,
  role: "gridcell" | "columnheader"
): HTMLElement {
  const cell = container.querySelector<HTMLElement>(
    `[role="${role}"][data-column-id="${METRIC_COLUMN_ID}"]`
  );
  if (!cell) {
    throw new Error(`No ${role} for column "${METRIC_COLUMN_ID}"`);
  }
  return cell;
}

describe("LOC/$ renders in the default text colour (ISS-5475)", () => {
  it("renders a real value with no tone class", () => {
    const { container } = renderTable();

    const cell = metricCell(container, "gridcell");
    expect(
      within(cell).getByText(CATALOG_LOC_PER_DOLLAR_TEXT)
    ).toBeInTheDocument();
    expect(hasToneClass(cell)).toBe(false);
  });

  it("states no uncalibrated baseline in the column header", () => {
    const { container } = renderTable();

    const header = metricCell(container, "columnheader");
    const headerText = header.textContent ?? "";
    expect(header).toHaveTextContent(LOC_PER_DOLLAR_LABEL);
    expect(headerText).not.toMatch(STATED_BASELINE_COMPARISON);
    expect(headerText).not.toContain(RETIRED_BASELINE_TEXT);
  });

  it("explains the metric in the column header", () => {
    const { container } = renderTable();

    const header = metricCell(container, "columnheader");
    expect(within(header).getByTestId("tooltip-content")).toHaveTextContent(
      AGENTS_METRIC_COLUMN_TOOLTIP
    );
  });

  it("leaves the unavailable dash and its alignment unchanged", () => {
    const { container } = renderTable({
      items: [makeComponent({ locPerDollar: null })],
    });

    const cell = metricCell(container, "gridcell");
    expect(within(cell).getByText(EMPTY_VALUE_GLYPH)).toHaveClass(
      ALIGN_END_CLASS
    );
    expect(hasToneClass(cell)).toBe(false);
  });
});

describe("LOC/$ on the narrow card carries its unit (ISS-5475)", () => {
  it("labels the value in the card header", () => {
    renderTable({ mode: "compact" });

    const label = screen.getByText(LOC_PER_DOLLAR_LABEL);
    expect(label).toBeInTheDocument();
    const group = label.parentElement as HTMLElement;
    expect(
      within(group).getByText(CATALOG_LOC_PER_DOLLAR_TEXT)
    ).toBeInTheDocument();
  });

  it("drops the labelled group entirely when the metric is unavailable", () => {
    renderTable({
      mode: "compact",
      items: [makeComponent({ locPerDollar: null })],
    });

    expect(screen.queryByText(LOC_PER_DOLLAR_LABEL)).not.toBeInTheDocument();
    for (const dash of screen.queryAllByText(EMPTY_VALUE_GLYPH)) {
      expect(dash.closest("dd")).not.toBeNull();
    }
  });
});
