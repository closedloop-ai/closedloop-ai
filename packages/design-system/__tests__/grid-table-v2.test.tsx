import {
  GridTableV2,
  type GridTableV2Column,
  type GridTableV2Group,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; owner: string; status: string };

const COLUMNS: GridTableV2Column[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
];

const GRID_TEMPLATE = "minmax(200px, 1fr) 120px 120px";

const UNGROUPED_ROWS: Row[] = [
  { id: "1", name: "Alpha", owner: "ada", status: "Active" },
  { id: "2", name: "Beta", owner: "linus", status: "Done" },
];

const GROUPS: GridTableV2Group<Row>[] = [
  {
    key: "active",
    label: "Active",
    items: [{ id: "1", name: "Alpha", owner: "ada", status: "Active" }],
  },
  {
    key: "done",
    label: "Done",
    items: [{ id: "2", name: "Beta", owner: "linus", status: "Done" }],
  },
];

function renderTable(
  props: Partial<React.ComponentProps<typeof GridTableV2<Row>>>
) {
  return render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={UNGROUPED_ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) =>
        columnId === "owner" ? row.owner : row.status
      }
      renderLead={(row) => <span>{row.name}</span>}
      {...props}
    />
  );
}

function getNavigableCells(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-grid-cell]"));
}

function attributeNames(element: HTMLElement): string[] {
  return Array.from(element.attributes, (attribute) => attribute.name).sort();
}

describe("GridTableV2 accessibility semantics", () => {
  it("preserves mounted cells when append content starts and settles", () => {
    const props = {
      columns: COLUMNS,
      getRowId: (row: Row) => row.id,
      gridTemplateColumns: GRID_TEMPLATE,
      items: UNGROUPED_ROWS,
      leadingLabel: "Name",
      mode: "expanded" as const,
      renderCell: (_columnId: string, row: Row) => row.owner,
      renderLead: (row: Row) => <input aria-label={row.name} defaultValue="" />,
    };
    const { rerender } = render(<GridTableV2 {...props} />);
    const grid = screen.getByRole("grid");
    const editor = screen.getByRole("textbox", { name: "Alpha" });
    fireEvent.change(editor, { target: { value: "uncommitted" } });
    editor.focus();

    rerender(
      <GridTableV2 {...props} trailingContent={<div>Loading more rows</div>} />
    );
    expect(screen.getByRole("grid")).toBe(grid);
    expect(screen.getByRole("textbox", { name: "Alpha" })).toBe(editor);
    expect(editor).toHaveValue("uncommitted");
    expect(editor).toHaveFocus();

    rerender(<GridTableV2 {...props} />);
    expect(screen.getByRole("grid")).toBe(grid);
    expect(screen.getByRole("textbox", { name: "Alpha" })).toBe(editor);
    expect(editor).toHaveValue("uncommitted");
    expect(editor).toHaveFocus();
  });

  it("declares grid/row/cell roles with paired column indexes", () => {
    renderTable({});

    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("aria-colcount", "3");

    const [headerRow, ...bodyRows] = within(grid).getAllByRole("row");
    expect(
      within(headerRow)
        .getAllByRole("columnheader")
        .map((cell) => cell.getAttribute("aria-colindex"))
    ).toEqual(["1", "2", "3"]);

    for (const row of bodyRows) {
      expect(
        within(row)
          .getAllByRole("gridcell")
          .map((cell) => cell.getAttribute("aria-colindex"))
      ).toEqual(["1", "2", "3"]);
    }
  });

  it("keeps exactly one cell in the tab order (roving tabindex)", () => {
    renderTable({});

    const cells = getNavigableCells();
    expect(cells).toHaveLength(6);
    expect(cells.filter((cell) => cell.tabIndex === 0)).toHaveLength(1);
    expect(cells[0]?.tabIndex).toBe(0);
  });

  it("does not report missing keys for fixed cells beside mapped cells", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    try {
      renderTable({});

      expect(
        consoleError.mock.calls.some((call) =>
          call.some(
            (argument) =>
              typeof argument === "string" &&
              argument.includes('unique "key" prop')
          )
        )
      ).toBe(false);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("moves the single tab stop with focus", () => {
    renderTable({});

    const cells = getNavigableCells();
    const secondCell = cells[1];
    if (!secondCell) {
      throw new Error("expected a second navigable cell");
    }
    fireEvent.focus(secondCell);

    expect(secondCell.tabIndex).toBe(0);
    expect(cells.filter((cell) => cell.tabIndex === 0)).toHaveLength(1);
  });

  it.each([
    ["onRowSelectionToggle", { onRowSelectionToggle: vi.fn() }],
    ["onSelectAllRows", { onSelectAllRows: vi.fn() }],
  ] as const)(
    "declares itself multi-selectable once %s is wired",
    (_name, props) => {
      renderTable(props);

      expect(screen.getByRole("grid")).toHaveAttribute(
        "aria-multiselectable",
        "true"
      );
    }
  );

  it("leaves the attribute off a grid with no selection callbacks", () => {
    renderTable({});

    expect(screen.getByRole("grid")).not.toHaveAttribute(
      "aria-multiselectable"
    );
  });

  it("wraps each group in a rowgroup whose header row spans every column", () => {
    renderTable({ groups: GROUPS, items: [] });

    const rowGroups = screen.getAllByRole("rowgroup");
    expect(rowGroups).toHaveLength(GROUPS.length);

    const groupHeaderCell = within(rowGroups[0] as HTMLElement).getAllByRole(
      "gridcell"
    )[0];
    expect(groupHeaderCell).toHaveAttribute("aria-colspan", "3");
  });
});

describe("GridTableV2 keyboard navigation", () => {
  it("crosses a group boundary on ArrowDown", () => {
    const onRowKeyboardNavigate = vi.fn();
    renderTable({
      groups: GROUPS,
      items: [],
      onRowKeyboardNavigate,
    });

    const cells = getNavigableCells();
    const firstLeadCell = cells[0];
    if (!firstLeadCell) {
      throw new Error("expected a lead cell in the first group");
    }
    fireEvent.keyDown(firstLeadCell, { key: "ArrowDown" });

    expect(document.activeElement).toBe(cells[3]);
    expect(onRowKeyboardNavigate).toHaveBeenCalledTimes(1);
    expect(onRowKeyboardNavigate.mock.calls[0]?.[0]).toMatchObject({ id: "2" });
  });

  it("leaves the key alone at the last row so it keeps its native meaning", () => {
    const onRowKeyboardNavigate = vi.fn();
    renderTable({ groups: GROUPS, items: [], onRowKeyboardNavigate });

    const cells = getNavigableCells();
    const lastGroupLeadCell = cells[3];
    if (!lastGroupLeadCell) {
      throw new Error("expected a lead cell in the last group");
    }
    fireEvent.keyDown(lastGroupLeadCell, { key: "ArrowDown" });

    expect(onRowKeyboardNavigate).not.toHaveBeenCalled();
  });

  it("moves across cells within a row on ArrowRight", () => {
    renderTable({});

    const cells = getNavigableCells();
    const firstCell = cells[0];
    if (!firstCell) {
      throw new Error("expected a first cell");
    }
    fireEvent.keyDown(firstCell, { key: "ArrowRight" });

    expect(document.activeElement).toBe(cells[1]);
  });
});

describe("GridTableV2 without a child accessor", () => {
  const GRID_ATTRIBUTES = ["aria-colcount", "class", "data-grid-body", "role"];
  const ROW_ATTRIBUTES = [
    "class",
    "data-grid-row",
    "data-grid-row-id",
    "draggable",
    "role",
    "style",
  ];
  const LEAD_CELL_ATTRIBUTES = [
    "aria-colindex",
    "class",
    "data-grid-cell",
    "data-grid-lead-cell",
    "role",
    "tabindex",
  ];

  it("declares the plain grid role, never treegrid", () => {
    renderTable({});

    expect(screen.getByRole("grid")).toBeInTheDocument();
    expect(screen.queryByRole("treegrid")).not.toBeInTheDocument();
  });

  it("emits exactly the grid attributes it emitted before", () => {
    renderTable({});

    expect(attributeNames(screen.getByRole("grid"))).toEqual(GRID_ATTRIBUTES);
  });

  it("emits exactly the row attributes it emitted before", () => {
    renderTable({});

    const [, firstBodyRow] = within(screen.getByRole("grid")).getAllByRole(
      "row"
    );
    expect(attributeNames(firstBodyRow as HTMLElement)).toEqual(ROW_ATTRIBUTES);
  });

  it("emits exactly the identity-cell attributes it emitted before", () => {
    renderTable({});

    expect(attributeNames(getNavigableCells()[0] as HTMLElement)).toEqual(
      LEAD_CELL_ATTRIBUTES
    );
  });

  it("puts no disclosure control in the identity cell", () => {
    renderTable({});

    expect(
      within(getNavigableCells()[0] as HTMLElement).queryByRole("button")
    ).toBeNull();
  });

  it("leaves ArrowLeft at the first cell its native meaning", () => {
    renderTable({});

    const [firstCell] = getNavigableCells();
    if (!firstCell) {
      throw new Error("expected a first cell");
    }
    act(() => firstCell.focus());
    fireEvent.keyDown(firstCell, { key: "ArrowLeft" });

    expect(document.activeElement).toBe(firstCell);
    expect(firstCell).not.toHaveAttribute("aria-expanded");
  });
});

describe("GridTableV2 row click", () => {
  it("skips onRowClick when the click lands on an interactive control", () => {
    const onRowClick = vi.fn();
    renderTable({
      onRowClick,
      renderCell: (columnId, row) =>
        columnId === "owner" ? (
          <button type="button">{row.owner}</button>
        ) : (
          row.status
        ),
    });

    fireEvent.click(screen.getByRole("button", { name: "ada" }));

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("still selects the row for a click on inert cell content", () => {
    const onRowClick = vi.fn();
    renderTable({ onRowClick });

    fireEvent.click(screen.getByText("Alpha"));

    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});
