import {
  GRID_TABLE_V2_FAVORITE_TRACK,
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [{ id: "1", name: "Alpha" }];
const COLUMNS: GridTableV2Column[] = [{ id: "status", label: "Status" }];
const TEMPLATE = "240px 190px";
const TEMPLATE_WITH_UTILITY = `${GRID_TABLE_V2_FAVORITE_TRACK} ${TEMPLATE}`;

const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";
const UTILITY_OFFSET_PX = "36px";
const WIDE_UTILITY_TRACK = "52px";
const LEAD_HEADER_PATTERN = /name/i;

describe("GridTableV2 pinLeadColumn (ISS-9223)", () => {
  it("pins the identity header and body cells at the left edge", () => {
    renderGrid({ pinLeadColumn: true });

    for (const cell of [leadHeaderCell(), leadBodyCell()]) {
      expect(cell).toHaveClass(STICKY_CLASS);
      expect(cell).toHaveClass(LEFT_EDGE_CLASS);
    }
  });

  it("leaves both identity cells unpinned by default", () => {
    renderGrid({});

    for (const cell of [leadHeaderCell(), leadBodyCell()]) {
      expect(cell).not.toHaveClass(STICKY_CLASS);
      expect(cell).not.toHaveClass(LEFT_EDGE_CLASS);
    }
  });

  it("pins the utility track and offsets the identity cell behind it", () => {
    renderGrid(withUtilityTrack({ pinLeadColumn: true }));

    expect(utilityBodyCell()).toHaveClass(STICKY_CLASS);
    expect(utilityBodyCell()).toHaveClass(LEFT_EDGE_CLASS);
    expect(leadBodyCell()).toHaveClass(STICKY_CLASS);
    expect(leadBodyCell().style.left).toBe(UTILITY_OFFSET_PX);
    expect(leadBodyCell()).not.toHaveClass(LEFT_EDGE_CLASS);
  });

  it("offsets the identity header by the same track as the body", () => {
    renderGrid(withUtilityTrack({ pinLeadColumn: true }));

    expect(leadHeaderCell().style.left).toBe(UTILITY_OFFSET_PX);
    expect(leadHeaderCell()).not.toHaveClass(LEFT_EDGE_CLASS);
  });

  it("offsets the identity cells by a utility track that is not the favourite width", () => {
    renderGrid(
      withUtilityTrack({
        gridTemplateColumns: `${WIDE_UTILITY_TRACK} ${TEMPLATE}`,
        pinLeadColumn: true,
      })
    );

    expect(utilityBodyCell()).toHaveClass(LEFT_EDGE_CLASS);
    for (const cell of [leadHeaderCell(), leadBodyCell()]) {
      expect(cell).toHaveClass(STICKY_CLASS);
      expect(cell.style.left).toBe(WIDE_UTILITY_TRACK);
    }
  });

  it("falls back to the documented utility width when the leading track is not a length", () => {
    renderGrid(
      withUtilityTrack({
        gridTemplateColumns: `minmax(36px, 1fr) ${TEMPLATE}`,
        pinLeadColumn: true,
      })
    );

    expect(leadBodyCell().style.left).toBe(GRID_TABLE_V2_FAVORITE_TRACK);
  });
});

function withUtilityTrack(
  overrides: Partial<React.ComponentProps<typeof GridTableV2<Row>>>
): Partial<React.ComponentProps<typeof GridTableV2<Row>>> {
  return {
    gridTemplateColumns: TEMPLATE_WITH_UTILITY,
    leadingUtilityLabel: "Favorite",
    renderLeadingUtility: () => (
      <button type="button">{UTILITY_CONTROL_LABEL}</button>
    ),
    ...overrides,
  };
}

function renderGrid(
  overrides: Partial<React.ComponentProps<typeof GridTableV2<Row>>>
) {
  render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      mode="expanded"
      renderCell={(columnId) => columnId}
      renderLead={(row) => <span>{row.name}</span>}
      {...overrides}
    />
  );
}

function leadHeaderCell(): HTMLElement {
  return screen.getByRole("columnheader", { name: LEAD_HEADER_PATTERN });
}

function leadBodyCell(): HTMLElement {
  return closestCell(screen.getByText(ROWS[0].name), "lead value");
}

function utilityBodyCell(): HTMLElement {
  return closestCell(
    screen.getByRole("button", { name: UTILITY_CONTROL_LABEL }),
    "utility control"
  );
}

function closestCell(node: HTMLElement, what: string): HTMLElement {
  const cell = node.closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error(`${what} is not inside a table cell`);
  }
  return cell;
}

const UTILITY_CONTROL_LABEL = "Favorite Alpha";
