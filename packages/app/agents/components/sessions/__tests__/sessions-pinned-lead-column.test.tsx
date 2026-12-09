import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import type { GridTableV2Column } from "@repo/design-system/components/ui/grid-table-v2";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListGridV2 } from "../sessions-list-grid-v2";
import { emptySessionsGridSelection } from "./sessions-selection.test-helpers";
import { renderWithFlags } from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ROW_NAME = "agent/pinned-lead";
const ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({ id: "ses-1", name: ROW_NAME }),
];
const COLUMNS: readonly GridTableV2Column[] = [
  { id: "status", label: "Status" },
];

const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";
const OPAQUE_SURFACE_CLASS = "bg-[var(--grid-table-surface,var(--background))]";
const UTILITY_OFFSET_PX = "36px";
const LEAD_HEADER_PATTERN = new RegExp(LIST_LEAD_COLUMN_LABEL);
const FAVORITE_LABEL = `Add ${ROW_NAME} to favorites`;

describe("Sessions pinned lead column (ISS-9223)", () => {
  it("pins the identity header and body cells", () => {
    renderSessionsGrid({ favorites: false });

    for (const cell of [leadHeaderCell(), leadBodyCell()]) {
      expect(cell).toHaveClass(STICKY_CLASS);
      expect(cell).toHaveClass(LEFT_EDGE_CLASS);
      expect(cell).toHaveClass(OPAQUE_SURFACE_CLASS);
    }
  });

  it("leaves a data cell out of the pinned region", () => {
    renderSessionsGrid({ favorites: false });

    const dataCell = closestCell(
      screen.getByText(COLUMNS[0].id),
      "status cell"
    );
    expect(dataCell).not.toHaveClass(STICKY_CLASS);
    expect(dataCell).not.toHaveClass(LEFT_EDGE_CLASS);
  });

  it("pins the favourite track and offsets the identity cell behind it", () => {
    renderSessionsGrid({ favorites: true });

    const favoriteCell = favoriteBodyCell();
    expect(favoriteCell).toHaveClass(STICKY_CLASS);
    expect(favoriteCell).toHaveClass(LEFT_EDGE_CLASS);
    expect(favoriteCell).toHaveClass(OPAQUE_SURFACE_CLASS);

    const identityCell = leadBodyCell();
    expect(identityCell).toHaveClass(STICKY_CLASS);
    expect(identityCell.style.left).toBe(UTILITY_OFFSET_PX);
    expect(identityCell).not.toHaveClass(LEFT_EDGE_CLASS);
    expect(identityCell).toHaveClass(OPAQUE_SURFACE_CLASS);
  });

  it("offsets the identity header by the same track the body uses", () => {
    renderSessionsGrid({ favorites: true });

    expect(leadHeaderCell().style.left).toBe(UTILITY_OFFSET_PX);
    expect(leadHeaderCell()).not.toHaveClass(LEFT_EDGE_CLASS);
  });

  it("carries the row hover tint on an overlay rather than as its background", () => {
    renderSessionsGrid({ favorites: false });

    expect(leadBodyCell()).toHaveClass("group-hover:before:bg-muted/40");
    expect(leadBodyCell()).not.toHaveClass("group-hover:bg-muted/40");
  });
});

function renderSessionsGrid({ favorites }: { favorites: boolean }) {
  stubContainerWidthPx(1400);
  renderWithFlags(
    <SessionsListGridV2
      columnOrder={COLUMNS.map((column) => column.id)}
      columns={COLUMNS}
      columnWidths={{ status: 160 }}
      favorites={
        favorites
          ? {
              favoriteIds: new Set<string>(),
              isUnavailable: false,
              onChange: () => undefined,
            }
          : undefined
      }
      gridTemplateColumns={favorites ? "36px 240px 160px" : "240px 160px"}
      headerActions={{
        getFilterContent: () => null,
        onGroup: () => undefined,
      }}
      items={ROWS}
      leadingColumnWidth={240}
      mode="expanded"
      onColumnWidthChange={() => undefined}
      onLeadingColumnWidthChange={() => undefined}
      onSort={() => undefined}
      renderCell={(columnId) => columnId}
      renderLead={(row) => <span>{row.name}</span>}
      selection={emptySessionsGridSelection()}
      showGroupCounts={false}
      sortBy={null}
      sortDir="asc"
    />,
    []
  );
}

function leadHeaderCell(): HTMLElement {
  return screen.getByRole("columnheader", { name: LEAD_HEADER_PATTERN });
}

function leadBodyCell(): HTMLElement {
  return closestCell(screen.getByText(ROW_NAME), "session name");
}

function favoriteBodyCell(): HTMLElement {
  return closestCell(
    screen.getByRole("button", { name: FAVORITE_LABEL }),
    "favorite control"
  );
}

function closestCell(node: HTMLElement, what: string): HTMLElement {
  const cell = node.closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`${what} is not inside a table cell`);
  }
  return cell;
}
