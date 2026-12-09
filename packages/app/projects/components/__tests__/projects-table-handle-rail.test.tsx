import { ProjectStatus } from "@repo/api/src/types/project";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import { render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX } from "../../lib/project-summary-columns";
import type { ProjectSummaryRow } from "../../lib/project-summary-row";
import { buildProjectGroups } from "../../lib/project-summary-view";
import { ProjectsTable } from "../projects-table";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

const ROWS: ProjectSummaryRow[] = ["1", "2"].map((id) => ({
  childTaskCount: null,
  code: null,
  completionPercentage: null,
  dueDateLabel: null,
  dueDateMs: null,
  id,
  name: `Project ${id}`,
  owner: null,
  priority: null,
  status: ProjectStatus.InProgress,
  updatedAtMs: 0,
  updatedLabel: "just now",
}));

const RAIL_PX = Number.parseFloat(GRID_TABLE_V2_FAVORITE_TRACK);

let restoreWidth: (() => void) | undefined;

afterEach(() => {
  restoreWidth?.();
  restoreWidth = undefined;
});

function renderTable(withHandle: boolean): string {
  restoreWidth = stubContainerWidthPx(1280);
  const groups = buildProjectGroups({
    groupBy: "status",
    groupOrder: "custom",
    rows: ROWS,
    secondaryGroupBy: "none",
    secondaryGroupOrder: "custom",
    showEmptyGroups: false,
    showEmptySubgroups: false,
  });
  render(
    <ProjectsTable
      groups={groups}
      rowDrag={
        withHandle
          ? {
              canDragRow: () => true,
              getRowLabel: (row) => row.name,
              gripOnly: true,
            }
          : undefined
      }
      rows={ROWS}
    />
  );
  const row = document.querySelector<HTMLElement>('[data-grid-row-id="1"]');
  return row?.style.gridTemplateColumns ?? "";
}

describe("Project List handle rail width", () => {
  it("takes the rail's width out of the Name column's minimum", () => {
    const tracks = renderTable(true);

    expect(
      tracks.startsWith(
        `${GRID_TABLE_V2_FAVORITE_TRACK} minmax(${PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX - RAIL_PX}px, 1fr) `
      )
    ).toBe(true);
  });

  it("holds the handle alone: no select checkbox and no star slot", () => {
    renderTable(true);
    const row = document.querySelector<HTMLElement>('[data-grid-row-id="1"]');
    if (!row) {
      throw new Error("Expected the Project 1 row");
    }

    expect(within(row).queryByRole("checkbox")).toBeNull();
    expect(
      within(row).getAllByRole("button", {
        name: manualReorderHandleLabel("Project 1"),
      })
    ).toHaveLength(1);
  });

  it("keeps main's Name minimum when no handle shows", () => {
    const tracks = renderTable(false);

    expect(
      tracks.startsWith(
        `minmax(${PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX}px, 1fr) `
      )
    ).toBe(true);
  });
});
