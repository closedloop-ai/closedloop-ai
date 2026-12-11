import {
  buildGridTableCardFields,
  GridTable,
  type GridTableColumn,
  type GridTableGroup,
  ROW_ACTIONS_COLUMN,
} from "@repo/design-system/components/ui/grid-table";
import {
  AriaSort,
  type SortDirection,
} from "@repo/design-system/components/ui/sortable-column-header";
import { TableGridHeader } from "@repo/design-system/components/ui/table-grid-header";
import { render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string; owner: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", owner: "ada", status: "Active" },
  { id: "2", name: "Beta", owner: "linus", status: "Done" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner", sortable: true },
  { id: "status", label: "Status" },
];

const ACTIONS_COLUMN: GridTableColumn = ROW_ACTIONS_COLUMN;

const GRID_TEMPLATE = "minmax(200px, 1fr) 120px 120px";

const COLUMN_COUNT = 3;
const HEADER_ROW_COUNT = 1;

const GROUPS: GridTableGroup<Row>[] = [
  { key: "active", label: "Active", items: [ROWS[0]] },
  { key: "done", label: "Done", items: [ROWS[1]] },
];

const ARIA_STRUCTURE_RULES = [
  "aria-allowed-attr",
  "aria-allowed-role",
  "aria-required-children",
  "aria-required-parent",
  "aria-valid-attr-value",
];

function noop() {}

function gridTemplateFor(columns: readonly GridTableColumn[]): string {
  return ["minmax(200px, 1fr)", ...columns.map(() => "120px")].join(" ");
}

function renderGridTable(
  options: {
    columns?: GridTableColumn[];
    groups?: GridTableGroup<Row>[];
    sortBy?: string;
    sortDir?: SortDirection;
  } = {}
) {
  const columns = options.columns ?? COLUMNS;
  return render(
    <GridTable<Row>
      columns={columns}
      getRowId={(row) => row.id}
      gridTemplateColumns={gridTemplateFor(columns)}
      groups={options.groups}
      items={ROWS}
      leadingLabel="Name"
      leadingSortKey="name"
      onSort={noop}
      renderCell={(columnId, row) =>
        columnId === "owner" ? row.owner : row.status
      }
      renderLead={(row) => <span>{row.name}</span>}
      sortBy={options.sortBy ?? null}
      sortDir={options.sortDir ?? "asc"}
    />
  );
}

async function getAriaStructureViolations(container: Element) {
  const results = await axe.run(container, {
    resultTypes: ["violations"],
    runOnly: { type: "rule", values: ARIA_STRUCTURE_RULES },
  });
  return results.violations.map((violation) => ({
    id: violation.id,
    targets: violation.nodes.map((node) => node.target.join(" ")),
  }));
}

describe("GridTable ARIA table semantics", () => {
  it("owns every row from the table and every cell from its row", () => {
    renderGridTable();

    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("aria-colcount", String(COLUMN_COUNT));

    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(HEADER_ROW_COUNT + ROWS.length);
    for (const row of rows) {
      expect(row.parentElement).toBe(table);
    }

    const [headerRow, firstBodyRow] = rows;
    const bodyCells = within(firstBodyRow).getAllByRole("cell");
    expect(bodyCells).toHaveLength(COLUMN_COUNT);
    for (const cell of bodyCells) {
      expect(cell.parentElement).toBe(firstBodyRow);
    }
    expect(within(headerRow).queryAllByRole("cell")).toHaveLength(0);
  });

  it("pairs each body cell with the column header in the same track", () => {
    renderGridTable();

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    const headerCells = within(rows[0]).getAllByRole("columnheader");
    const bodyCells = within(rows[1]).getAllByRole("cell");

    expect(
      headerCells.map((cell) => cell.getAttribute("aria-colindex"))
    ).toEqual(["1", "2", "3"]);
    expect(bodyCells.map((cell) => cell.getAttribute("aria-colindex"))).toEqual(
      ["1", "2", "3"]
    );

    const headerByColIndex = new Map(
      headerCells.map((cell) => [cell.getAttribute("aria-colindex"), cell])
    );
    expect(
      bodyCells.map((cell) => [
        headerByColIndex.get(cell.getAttribute("aria-colindex"))?.textContent,
        cell.textContent,
      ])
    ).toEqual([
      ["Name", "Alpha"],
      ["Owner", "ada"],
      ["Status", "Active"],
    ]);
  });

  it("names a visually label-less column instead of exposing a blank header", () => {
    renderGridTable({ columns: [...COLUMNS, ACTIONS_COLUMN] });

    const gridTable = screen.getByRole("table");
    expect(gridTable).toHaveAttribute("aria-colcount", "4");

    const rows = within(gridTable).getAllByRole("row");
    const headerCells = within(rows[0]).getAllByRole("columnheader");
    const bodyCells = within(rows[1]).getAllByRole("cell");
    expect(
      headerCells.map((cell) => cell.getAttribute("aria-colindex"))
    ).toEqual(["1", "2", "3", "4"]);
    expect(bodyCells.map((cell) => cell.getAttribute("aria-colindex"))).toEqual(
      ["1", "2", "3", "4"]
    );

    const actionsHeader = within(rows[0]).getByRole("columnheader", {
      name: ACTIONS_COLUMN.ariaLabel,
    });
    expect(actionsHeader).toHaveTextContent("");
    expect(bodyCells.at(-1)).toHaveAttribute(
      "aria-colindex",
      actionsHeader.getAttribute("aria-colindex")
    );
  });

  it("leaves a labeled column's visible text as its accessible name", () => {
    renderGridTable({
      columns: [{ id: "status", label: "Status", ariaLabel: "Ignored" }],
    });

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(
      within(rows[0]).getByRole("columnheader", { name: "Status" })
    ).not.toHaveAttribute("aria-label");
  });

  it("announces sort state only on the columns that can be sorted", () => {
    renderGridTable({ sortBy: "owner", sortDir: "desc" });

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    const [leadHeader, ownerHeader, statusHeader] = within(
      rows[0]
    ).getAllByRole("columnheader");

    expect(ownerHeader).toHaveAttribute("aria-sort", AriaSort.Descending);
    expect(leadHeader).toHaveAttribute("aria-sort", AriaSort.None);
    expect(statusHeader).not.toHaveAttribute("aria-sort");
  });

  it("names a blank-label column from its id when it declares no ariaLabel", () => {
    const unnamedColumn: GridTableColumn = { id: "actions", label: "" };
    renderGridTable({ columns: [...COLUMNS, unnamedColumn] });

    const headerRow = within(screen.getByRole("table")).getAllByRole("row")[0];
    const trailingHeader = within(headerRow)
      .getAllByRole("columnheader")
      .at(-1);
    expect(trailingHeader).toHaveTextContent("");
    expect(trailingHeader).toHaveAttribute("aria-label", unnamedColumn.id);
    expect(
      within(headerRow).getByRole("columnheader", { name: unnamedColumn.id })
    ).toBe(trailingHeader);
  });

  it("keeps a collapsible group header inside the table's reading order", () => {
    renderGridTable({ groups: GROUPS });

    const table = screen.getByRole("table");
    const rowGroups = within(table).getAllByRole("rowgroup");
    expect(rowGroups).toHaveLength(GROUPS.length);
    for (const rowGroup of rowGroups) {
      expect(rowGroup.parentElement).toBe(table);
    }

    const firstGroupRows = within(rowGroups[0]).getAllByRole("row");
    expect(firstGroupRows).toHaveLength(
      HEADER_ROW_COUNT + GROUPS[0].items.length
    );
    for (const row of firstGroupRows) {
      expect(row.parentElement).toBe(rowGroups[0]);
    }

    const groupHeaderCell = within(firstGroupRows[0]).getByRole("cell");
    expect(groupHeaderCell.parentElement).toBe(firstGroupRows[0]);
    expect(groupHeaderCell).toHaveAttribute(
      "aria-colspan",
      String(COLUMN_COUNT)
    );
    expect(within(groupHeaderCell).getByRole("button")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
  });

  it("passes the axe ARIA-structure rules flat and grouped", async () => {
    const columns = [...COLUMNS, ACTIONS_COLUMN];

    const flat = renderGridTable({ columns });
    const flatViolations = await getAriaStructureViolations(flat.container);
    flat.unmount();

    const grouped = renderGridTable({ columns, groups: GROUPS });
    const groupedViolations = await getAriaStructureViolations(
      grouped.container
    );

    expect(flatViolations).toEqual([]);
    expect(groupedViolations).toEqual([]);
  });

  it("emits no orphan row/columnheader when the header is rendered standalone", () => {
    render(
      <TableGridHeader
        columns={COLUMNS}
        gridTemplateColumns={GRID_TEMPLATE}
        onSort={noop}
        sortBy={null}
        sortDir="asc"
      />
    );

    expect(screen.queryByRole("row")).toBeNull();
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    expect(screen.getByText("Status")).toBeInTheDocument();
  });
});

describe("buildGridTableCardFields card term", () => {
  const CARD_COLUMNS: GridTableColumn[] = [
    { id: "owner", label: "Owner" },
    { id: "actions", label: "", ariaLabel: "Actions" },
    { id: "installed", label: "", cardLabel: "Installed" },
  ];
  const renderCell = (columnId: string) => `cell:${columnId}`;

  it("does not borrow a column's ariaLabel as its card dt term", () => {
    const [, actionsField] = buildGridTableCardFields(
      CARD_COLUMNS,
      new Set<string>(),
      renderCell,
      {}
    );

    expect(actionsField.key).toBe("actions");
    expect(actionsField.label).toBe("");
  });

  it("uses cardLabel as the visible dt term for a label-less column", () => {
    const [, , installedField] = buildGridTableCardFields(
      CARD_COLUMNS,
      new Set<string>(),
      renderCell,
      {}
    );

    expect(installedField.key).toBe("installed");
    expect(installedField.label).toBe("Installed");
  });

  it("keeps a visible label as the dt term and ignores cardLabel", () => {
    const [ownerField] = buildGridTableCardFields(
      [{ id: "owner", label: "Owner", cardLabel: "Ignored" }],
      new Set<string>(),
      renderCell,
      {}
    );

    expect(ownerField.label).toBe("Owner");
  });

  it("drops excluded columns from the card body entirely", () => {
    const fields = buildGridTableCardFields(
      CARD_COLUMNS,
      new Set(["actions"]),
      renderCell,
      {}
    );

    expect(fields.map((field) => field.key)).toEqual(["owner", "installed"]);
  });
});
