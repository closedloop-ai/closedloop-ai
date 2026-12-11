import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ProjectSummaryRow } from "../../lib/project-summary-row";
import {
  buildProjectGroups,
  NO_PRIORITY_GROUP_KEY,
  UNOWNED_GROUP_KEY,
} from "../../lib/project-summary-view";
import { ProjectsTable } from "../projects-table";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

function row(
  overrides: Partial<ProjectSummaryRow> & Pick<ProjectSummaryRow, "id" | "name">
): ProjectSummaryRow {
  return {
    childTaskCount: null,
    code: null,
    completionPercentage: null,
    dueDateLabel: null,
    dueDateMs: null,
    owner: null,
    priority: null,
    status: ProjectStatus.InProgress,
    updatedAtMs: 0,
    updatedLabel: "just now",
    ...overrides,
  };
}

const ADA = { initials: "AL", name: "Ada Lovelace" };
const GRACE = { initials: "GH", name: "Grace Hopper" };

const ROWS: ProjectSummaryRow[] = [
  row({ id: "1", name: "Apollo", owner: ADA, priority: Priority.High }),
  row({ id: "2", name: "Borealis", owner: GRACE, priority: Priority.High }),
  row({ id: "3", name: "Cassini", owner: ADA, priority: Priority.Low }),
];

function renderGroupedTable(showEmptySubgroups: boolean) {
  const groups = buildProjectGroups({
    groupBy: "priority",
    groupOrder: "custom",
    rows: ROWS,
    secondaryGroupBy: "owner",
    secondaryGroupOrder: "custom",
    showEmptyGroups: false,
    showEmptySubgroups,
  });
  render(<ProjectsTable groups={groups} rows={ROWS} />);
  return groups;
}

function renderOwnerGroupedTable(showEmptySubgroups: boolean) {
  const groups = buildProjectGroups({
    groupBy: "owner",
    groupOrder: "custom",
    rows: ROWS,
    secondaryGroupBy: "priority",
    secondaryGroupOrder: "custom",
    showEmptyGroups: false,
    showEmptySubgroups,
  });
  render(<ProjectsTable groups={groups} rows={ROWS} />);
}

function bandHeader(label: string): HTMLElement {
  const header = screen
    .getAllByRole("button")
    .find((button) => button.textContent?.startsWith(label));
  if (!header) {
    throw new Error(`no band header for ${label}`);
  }
  return header;
}

const CELL_SELECTOR = '[role="gridcell"]';
const SPANNING_CELL_SELECTOR = '[role="gridcell"][aria-colspan]';

function paintedOutline(): string[] {
  return screen.getAllByRole("row").flatMap((element) => {
    const spanning = element.querySelector(SPANNING_CELL_SELECTOR);
    if (spanning) {
      const button = spanning.querySelector("button");
      return button ? [`band:${button.textContent ?? ""}`] : [];
    }
    const firstCell = element.querySelector(CELL_SELECTOR);
    return firstCell ? [firstCell.textContent ?? ""] : [];
  });
}

describe("ProjectsTable secondary grouping in list mode", () => {
  it("renders each nested owner band under its priority band, with that band's rows", () => {
    renderGroupedTable(false);

    const outline = paintedOutline();
    const highIndex = outline.indexOf("band:High2");
    const adaIndex = outline.indexOf("band:Ada Lovelace1");

    expect(highIndex).toBeGreaterThanOrEqual(0);
    expect(adaIndex).toBe(highIndex + 1);
    expect(outline[adaIndex + 1]).toContain("Apollo");
  });

  it("paints every project exactly once across the two levels", () => {
    renderGroupedTable(false);

    const projectRows = paintedOutline().filter(
      (entry) => !entry.startsWith("band:")
    );

    expect(projectRows).toHaveLength(ROWS.length);
    for (const project of ROWS) {
      expect(
        projectRows.filter((entry) => entry.includes(project.name))
      ).toHaveLength(1);
    }
  });

  it("keeps an empty nested band when the host asks to show empty subgroups", () => {
    renderOwnerGroupedTable(true);

    expect(paintedOutline()).toContain("band:Urgent0");
  });

  it("drops that empty nested band when the host asks to hide empty subgroups", () => {
    renderOwnerGroupedTable(false);

    expect(paintedOutline()).not.toContain("band:Urgent0");
    expect(paintedOutline()).toContain("band:High1");
  });

  it("names the unowned and no-priority bands rather than dropping those rows", () => {
    const groups = buildProjectGroups({
      groupBy: "priority",
      groupOrder: "custom",
      rows: [row({ id: "9", name: "Drifter" })],
      secondaryGroupBy: "owner",
      secondaryGroupOrder: "custom",
      showEmptyGroups: false,
      showEmptySubgroups: false,
    });
    render(
      <ProjectsTable
        groups={groups}
        rows={[row({ id: "9", name: "Drifter" })]}
      />
    );

    expect(bandHeader(UNOWNED_GROUP_KEY)).toBeTruthy();
    expect(groups?.some((group) => group.key === NO_PRIORITY_GROUP_KEY)).toBe(
      true
    );
    expect(paintedOutline().some((entry) => entry.includes("Drifter"))).toBe(
      true
    );
  });
});
