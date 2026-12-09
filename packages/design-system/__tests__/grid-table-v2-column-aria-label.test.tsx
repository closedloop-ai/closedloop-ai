import {
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { TableGridHeaderV2 } from "@closedloop-ai/design-system/components/ui/table-grid-header-v2";
import {
  ColumnFieldKind,
  createColumnRegistry,
} from "@closedloop-ai/design-system/lib/column-registry";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [{ id: "r1", name: "Alpha" }];

const ACTIONS_COLUMN_ID = "actions";
const ACTIONS_NAME = "Row actions";
const RESIZE_HANDLE_NAME = new RegExp(`^Resize ${ACTIONS_NAME} column,`);
const RESIZE_OWNER_HANDLE_NAME = /^Resize Owner column,/;
const RESIZE_ITEM_HANDLE_NAME = /^Resize Item column,/;
const LEAD_SORT_OPTIONS = [
  { key: "name", label: "Name" },
  { key: "updated", label: "Updated" },
] as const;

function renderGrid(
  columns: readonly GridTableV2Column[],
  extra?: { resizable?: boolean }
) {
  return render(
    <GridTableV2<Row>
      columns={columns}
      columnWidths={extra?.resizable ? { [ACTIONS_COLUMN_ID]: 120 } : undefined}
      getRowId={(row) => row.id}
      gridTemplateColumns={`200px repeat(${columns.length}, 160px)`}
      headerActions={{}}
      items={ROWS}
      leadingLabel="Item"
      onColumnWidthChange={extra?.resizable ? vi.fn() : undefined}
      onSort={vi.fn()}
      renderCell={(columnId, row) => (columnId === "name" ? row.name : null)}
      renderLead={(row) => row.name}
      sortBy={null}
    />
  );
}

describe("GridTableV2 blank-label column accessible name", () => {
  it("names the columnheader from ariaLabel when the label is blank", () => {
    renderGrid([
      { id: "name", label: "Name" },
      { id: ACTIONS_COLUMN_ID, label: "", ariaLabel: ACTIONS_NAME },
    ]);
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_NAME })
    ).toBeInTheDocument();
  });

  it("leaves a visible label as the header's own accessible name", () => {
    renderGrid([
      { id: "owner", label: "Owner", ariaLabel: "Something else entirely" },
    ]);
    expect(
      screen.getByRole("columnheader", { name: "Owner" })
    ).not.toHaveAttribute("aria-label");
  });

  it("names the column-options button from ariaLabel, not a blank label", () => {
    renderGrid([
      {
        id: ACTIONS_COLUMN_ID,
        label: "",
        ariaLabel: ACTIONS_NAME,
        sortable: true,
      },
    ]);
    expect(
      screen.getByRole("button", { name: `${ACTIONS_NAME} column options` })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "column options" })
    ).not.toBeInTheDocument();
  });

  it("falls back to the column id when a blank-label column declares no ariaLabel", () => {
    renderGrid([{ id: ACTIONS_COLUMN_ID, label: "", sortable: true }]);
    expect(
      screen.getByRole("button", {
        name: `${ACTIONS_COLUMN_ID} column options`,
      })
    ).toBeInTheDocument();
  });

  it("names the columnheader from the column id when no ariaLabel is declared", () => {
    renderGrid([{ id: ACTIONS_COLUMN_ID, label: "" }]);
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_COLUMN_ID })
    ).toBeInTheDocument();
  });

  it("names the columnheader from the column id when ariaLabel is whitespace only", () => {
    renderGrid([{ id: ACTIONS_COLUMN_ID, label: "", ariaLabel: "   " }]);
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_COLUMN_ID })
    ).toBeInTheDocument();
  });

  it("names the standalone sort button of a blank-label column", () => {
    render(
      <GridTableV2<Row>
        columns={[
          {
            id: ACTIONS_COLUMN_ID,
            label: "",
            ariaLabel: ACTIONS_NAME,
            sortable: true,
          },
        ]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(
      screen.getByRole("button", { name: ACTIONS_NAME })
    ).toBeInTheDocument();
  });

  it("leaves a visible label as the sort button's own accessible name", () => {
    render(
      <GridTableV2<Row>
        columns={[
          {
            id: "owner",
            label: "Owner",
            ariaLabel: "Something else",
            sortable: true,
          },
        ]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(screen.getByRole("button", { name: "Owner" })).not.toHaveAttribute(
      "aria-label"
    );
  });

  it("names the resize handle of a blank-label column", () => {
    renderGrid(
      [{ id: ACTIONS_COLUMN_ID, label: "", ariaLabel: ACTIONS_NAME }],
      {
        resizable: true,
      }
    );
    expect(
      screen.getByRole("button", { name: RESIZE_HANDLE_NAME })
    ).toBeInTheDocument();
  });

  it("treats a whitespace-only label as blank, exactly as the registry does", () => {
    renderGrid([
      {
        id: ACTIONS_COLUMN_ID,
        label: "   ",
        ariaLabel: ACTIONS_NAME,
        sortable: true,
      },
    ]);
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_NAME })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `${ACTIONS_NAME} column options` })
    ).toBeInTheDocument();
  });

  it("withholds aria-label from a header rendered outside an ARIA table", () => {
    const { container } = render(
      <TableGridHeaderV2
        columns={[
          { id: ACTIONS_COLUMN_ID, label: "", ariaLabel: ACTIONS_NAME },
        ]}
        gridTemplateColumns="200px 160px"
        onSort={vi.fn()}
        sortBy={null}
        sortDir="asc"
      />
    );
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    const cell = container.querySelector(
      `[data-column-id="${ACTIONS_COLUMN_ID}"]`
    );
    expect(cell).not.toBeNull();
    expect(cell).not.toHaveAttribute("aria-label");
  });

  it("carries a validated registry's accessible name all the way to the element", () => {
    const registry = createColumnRegistry([
      {
        id: ACTIONS_COLUMN_ID,
        label: "",
        kind: ColumnFieldKind.Custom,
        ariaLabel: ACTIONS_NAME,
      },
    ]);
    renderGrid(registry.toGridColumns());
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_NAME })
    ).toBeInTheDocument();
  });
});

describe("GridTableV2 labelled column with an options menu (ISS-11837)", () => {
  it("names the columnheader by its label alone while the button keeps its name", () => {
    renderGrid([{ id: "owner", label: "Owner", sortable: true }]);
    expect(
      screen.getByRole("button", { name: "Owner column options" })
    ).toBeInTheDocument();
    const header = screen.getByRole("columnheader", { name: "Owner" });
    expect(header).toHaveAttribute("aria-label", "Owner");
    expect(header).toHaveAttribute("data-column-id", "owner");
  });

  it("names a resizable header by its label, not the resize handle's name", () => {
    renderGrid([{ id: ACTIONS_COLUMN_ID, label: "Owner", sortable: true }], {
      resizable: true,
    });
    expect(
      screen.getByRole("button", { name: RESIZE_OWNER_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Owner" })).toHaveAttribute(
      "aria-label",
      "Owner"
    );
  });

  it("uses the visible label, not a differing ariaLabel", () => {
    renderGrid([
      {
        id: "owner",
        label: "Owner",
        ariaLabel: "Something else entirely",
        sortable: true,
      },
    ]);
    expect(screen.getByRole("columnheader", { name: "Owner" })).toHaveAttribute(
      "aria-label",
      "Owner"
    );
  });

  it("names the sortable lead columnheader by its label alone", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner", sortable: true }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        headerActions={{}}
        items={ROWS}
        leadingLabel="Item"
        leadingSortKey="name"
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(
      screen.getByRole("button", { name: "Item column options" })
    ).toBeInTheDocument();
    const leadHeader = screen.getByRole("columnheader", { name: "Item" });
    expect(leadHeader).toHaveAttribute("aria-label", "Item");
    expect(leadHeader).toHaveAttribute("data-column-id", "__leading__");
  });

  it("withholds aria-label from the lead cell of a header rendered outside an ARIA table", () => {
    const { container } = render(
      <TableGridHeaderV2
        actions={{}}
        columns={[]}
        gridTemplateColumns="200px"
        leadingLabel="Item"
        leadingSortKey="name"
        onSort={vi.fn()}
        sortBy={null}
        sortDir="asc"
      />
    );
    expect(
      screen.getByRole("button", { name: "Item column options" })
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    const leadCell = container.querySelector('[data-column-id="__leading__"]');
    expect(leadCell).not.toBeNull();
    expect(leadCell).not.toHaveAttribute("aria-label");
  });

  it("withholds aria-label from a data cell with an options menu outside an ARIA table", () => {
    const { container } = render(
      <TableGridHeaderV2
        actions={{}}
        columns={[{ id: "owner", label: "Owner", sortable: true }]}
        gridTemplateColumns="200px 160px"
        onSort={vi.fn()}
        sortBy={null}
        sortDir="asc"
      />
    );
    expect(
      screen.getByRole("button", { name: "Owner column options" })
    ).toBeInTheDocument();
    const cell = container.querySelector('[data-column-id="owner"]');
    expect(cell).not.toBeNull();
    expect(cell).not.toHaveAttribute("aria-label");
  });
});

describe("GridTableV2 header with a named control and no options menu (ISS-11931)", () => {
  it("names a sort-button-only data header by its label alone", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner", sortable: true }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(
      screen.queryByRole("button", { name: "Owner column options" })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Owner" })).toHaveAttribute(
      "aria-label",
      "Owner"
    );
    expect(screen.getByRole("button", { name: "Owner" })).toBeInTheDocument();
  });

  it("names a resize-only data header by its label alone", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner" }]}
        columnWidths={{ owner: 160 }}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        onColumnWidthChange={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
      />
    );
    expect(
      screen.getByRole("button", { name: RESIZE_OWNER_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Owner" })).toHaveAttribute(
      "aria-label",
      "Owner"
    );
  });

  it("names a lead header with a plain sort button by its label alone", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        leadingSortKey="name"
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(screen.getByRole("button", { name: "Item" })).toBeInTheDocument();
    const leadHeader = screen.getByRole("columnheader", { name: "Item" });
    expect(leadHeader).toHaveAttribute("aria-label", "Item");
    expect(leadHeader).toHaveAttribute("data-column-id", "__leading__");
  });

  it("names a lead header with sort options and a resize handle by its label alone", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingColumnWidth={200}
        leadingLabel="Item"
        leadingSortOptions={LEAD_SORT_OPTIONS}
        onLeadingColumnWidthChange={vi.fn()}
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(screen.getByRole("button", { name: "Item" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RESIZE_ITEM_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Item" })).toHaveAttribute(
      "aria-label",
      "Item"
    );
  });

  it("keeps the ISS-9706 name on a blank-label resize-only header", () => {
    renderGrid(
      [{ id: ACTIONS_COLUMN_ID, label: "", ariaLabel: ACTIONS_NAME }],
      { resizable: true }
    );
    expect(
      screen.getByRole("button", { name: RESIZE_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("columnheader", { name: ACTIONS_NAME })
    ).toHaveAttribute("aria-label", ACTIONS_NAME);
  });

  it("leaves a lead header with no control unlabelled when its sort options are empty", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "owner", label: "Owner" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 160px"
        items={ROWS}
        leadingLabel="Item"
        leadingSortOptions={[]}
        onSort={vi.fn()}
        renderCell={() => null}
        renderLead={(row) => row.name}
        sortBy={null}
      />
    );
    expect(screen.queryByRole("button", { name: "Item" })).toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Item" })
    ).not.toHaveAttribute("aria-label");
  });

  it("withholds aria-label from resize-only data and lead cells outside an ARIA table", () => {
    const { container } = render(
      <TableGridHeaderV2
        columns={[{ id: "owner", label: "Owner" }]}
        gridTemplateColumns="200px 160px"
        leadingLabel="Item"
        leadingResize={{ onResize: vi.fn(), width: 200 }}
        onSort={vi.fn()}
        resize={{
          columnIds: ["owner"],
          getColumnWidth: () => 160,
          onResize: vi.fn(),
        }}
        sortBy={null}
        sortDir="asc"
      />
    );
    expect(
      screen.getByRole("button", { name: RESIZE_OWNER_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: RESIZE_ITEM_HANDLE_NAME })
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("columnheader")).toHaveLength(0);
    expect(
      container.querySelector('[data-column-id="owner"]')
    ).not.toHaveAttribute("aria-label");
    expect(
      container.querySelector('[data-column-id="__leading__"]')
    ).not.toHaveAttribute("aria-label");
  });
});
