import {
  GridTable,
  type GridTableColumn,
} from "@closedloop-ai/design-system/components/ui/grid-table";
import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import type { GridTableV2Column } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [{ id: "row-1", name: "Row One" }];

const COLUMNS: GridTableColumn[] = [
  { id: "alpha", label: "Alpha" },
  { id: "beta", label: "Beta" },
];

const TEMPLATE_WITH_UTILITY = "52px 200px 120px 120px";

const LEAD_COLUMN_INDEX = "2";
const DATA_COLUMN_INDEXES = ["3", "4"];

function ariaColIndex(element: Element): string | null {
  return element.getAttribute("aria-colindex");
}

function bodyRow(): HTMLElement {
  const row = document.querySelector<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error("no body row rendered");
  }
  return row;
}

function bodyCellFor(columnId: string): HTMLElement {
  const cell = bodyRow().querySelector<HTMLElement>(
    `[data-column-id="${columnId}"]`
  );
  if (!cell) {
    throw new Error(`no body cell rendered for column "${columnId}"`);
  }
  return cell;
}

function bodyDataColumnIndexes(
  columnIds: readonly string[]
): (string | null)[] {
  return columnIds.map((columnId) => ariaColIndex(bodyCellFor(columnId)));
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

function headerFor(name: string): HTMLElement {
  return screen.getByRole("columnheader", { name });
}

describe("GridTable header/body track pairing", () => {
  it("numbers a body-only utility track on both runs", () => {
    render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => <span>star</span>}
      />
    );

    expect(ariaColIndex(leadBodyCell())).toBe(LEAD_COLUMN_INDEX);
    expect(bodyDataColumnIndexes(["alpha", "beta"])).toEqual(
      DATA_COLUMN_INDEXES
    );

    expect(ariaColIndex(headerFor("Name"))).toBe(LEAD_COLUMN_INDEX);
    expect([headerFor("Alpha"), headerFor("Beta")].map(ariaColIndex)).toEqual(
      DATA_COLUMN_INDEXES
    );
  });

  it("numbers a header-only utility track on both runs", () => {
    render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        leadingUtilityHeader={<span>All</span>}
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );

    expect(ariaColIndex(headerFor("Name"))).toBe(LEAD_COLUMN_INDEX);
    expect([headerFor("Alpha"), headerFor("Beta")].map(ariaColIndex)).toEqual(
      DATA_COLUMN_INDEXES
    );

    expect(ariaColIndex(leadBodyCell())).toBe(LEAD_COLUMN_INDEX);
    expect(bodyDataColumnIndexes(["alpha", "beta"])).toEqual(
      DATA_COLUMN_INDEXES
    );
  });

  it("numbers a reordered column identically in the header and the body", () => {
    render(
      <GridTable<Row>
        columnOrder={["beta", "alpha"]}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => <span>star</span>}
      />
    );

    expect(bodyDataColumnIndexes(["beta", "alpha"])).toEqual(["3", "4"]);
    expect([headerFor("Beta"), headerFor("Alpha")].map(ariaColIndex)).toEqual([
      "3",
      "4",
    ]);

    expect(
      Array.from(bodyRow().querySelectorAll("[data-column-id]")).map((cell) =>
        cell.getAttribute("data-column-id")
      )
    ).toEqual(["beta", "alpha"]);
    expect(
      screen.getAllByRole("columnheader").map((header) => header.textContent)
    ).toEqual(["Utility", "Name", "Beta", "Alpha"]);
  });
});

describe("GridTableV2 pinned lead anchor", () => {
  const V2_COLUMNS: GridTableV2Column[] = [
    { id: "alpha", label: "Alpha" },
    { id: "beta", label: "Beta" },
  ];

  it("numbers a body-only utility track on both V2 runs", () => {
    render(
      <GridTableV2<Row>
        columns={V2_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => <span>star</span>}
      />
    );

    expect(screen.getAllByRole("columnheader").map(ariaColIndex)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(
      Array.from(bodyRow().children).map((cell) => ariaColIndex(cell))
    ).toEqual(["1", "2", "3", "4"]);
  });

  it("numbers a header-only utility track on both V2 runs", () => {
    render(
      <GridTableV2<Row>
        columns={V2_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        leadingUtilityHeader={<span>All</span>}
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );

    expect(screen.getAllByRole("columnheader").map(ariaColIndex)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
    expect(
      Array.from(bodyRow().children).map((cell) => ariaColIndex(cell))
    ).toEqual(["1", "2", "3", "4"]);
  });

  it("anchors the header and the body to one utility-track offset", () => {
    render(
      <GridTableV2<Row>
        columns={V2_COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={TEMPLATE_WITH_UTILITY}
        items={ROWS}
        leadingLabel="Name"
        pinLeadColumn
        renderCell={(columnId) => columnId}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => <span>star</span>}
      />
    );

    const leadHeader = headerFor("Name");

    expect(leadBodyCell().style.left).toBe("52px");
    expect(leadHeader.style.left).toBe("52px");

    expect(leadBodyCell()).not.toHaveClass("left-0");
    expect(leadHeader).not.toHaveClass("left-0");

    expect(leadBodyCell()).toHaveClass("sticky");
    expect(leadHeader).toHaveClass("sticky");
  });
});
