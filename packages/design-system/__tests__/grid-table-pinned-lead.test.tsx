import {
  GridTable,
  type GridTableColumn,
} from "@closedloop-ai/design-system/components/ui/grid-table";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [{ id: "1", name: "Alpha" }];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
];

const TEMPLATE = "minmax(300px, 1fr) 190px 190px";
const TEMPLATE_WITH_UTILITY = `52px ${TEMPLATE}`;

const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";

describe("GridTable pinLeadColumn (ISS-6959)", () => {
  it("pins the leading header cell and the leading body cell when opted in", () => {
    renderGridTable({ pinLeadColumn: true });

    expect(leadHeaderCell()).toHaveClass(STICKY_CLASS);
    expect(leadHeaderCell()).toHaveClass(LEFT_EDGE_CLASS);
    expect(leadBodyCell()).toHaveClass(STICKY_CLASS);
    expect(leadBodyCell()).toHaveClass(LEFT_EDGE_CLASS);
  });

  it("leaves both leading cells unpinned by default", () => {
    renderGridTable({});

    expect(leadHeaderCell()).not.toHaveClass(STICKY_CLASS);
    expect(leadHeaderCell()).not.toHaveClass(LEFT_EDGE_CLASS);
    expect(leadBodyCell()).not.toHaveClass(STICKY_CLASS);
    expect(leadBodyCell()).not.toHaveClass(LEFT_EDGE_CLASS);
  });

  it("stretches the pinned cell to the full row height", () => {
    renderGridTable({ pinLeadColumn: true });

    expect(leadBodyCell()).toHaveClass("h-full");
  });

  it("declines to pin the identity cell onto a leading utility track", () => {
    renderGridTable({
      gridTemplateColumns: TEMPLATE_WITH_UTILITY,
      leadingUtilityHeader: <span>All</span>,
      pinLeadColumn: true,
      renderLeadingUtility: () => (
        <input aria-label="Select row" type="checkbox" />
      ),
    });

    expect(leadBodyCell()).not.toHaveClass(STICKY_CLASS);
    expect(screen.getByLabelText("Select row")).toBeInTheDocument();
  });
});

function renderGridTable(
  overrides: Partial<React.ComponentProps<typeof GridTable<Row>>>
) {
  render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId) => columnId}
      renderLead={(row) => <span>{row.name}</span>}
      {...overrides}
    />
  );
}

function leadHeaderCell(): HTMLElement {
  return screen.getByRole("columnheader", { name: "Name" });
}

function leadBodyCell(): HTMLElement {
  const cell = screen
    .getByText(ROWS[0].name)
    .closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error("lead value is not inside a table cell");
  }
  return cell;
}
