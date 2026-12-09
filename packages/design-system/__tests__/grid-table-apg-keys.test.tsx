import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  TABLE_FAVORITE_FOCUS_FILL_CLASS,
  TableFavoriteCell,
} from "@closedloop-ai/design-system/components/ui/table-cell-primitives";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

type Row = { id: string; name: string };

const COLUMNS = [
  { id: "alpha", label: "Alpha" },
  { id: "bravo", label: "Bravo" },
  { id: "charlie", label: "Charlie" },
  { id: "delta", label: "Delta" },
];
const CELLS_PER_ROW = COLUMNS.length + 1;
const LAST_CELL_INDEX = CELLS_PER_ROW - 1;

const ROW_COUNT = 25;
const LAST_ROW_INDEX = ROW_COUNT - 1;
const ORIGIN_ROW_INDEX = 12;
const ORIGIN_CELL_INDEX = 2;
const EXPECTED_PAGE_ROWS = 10;

const ROWS: Row[] = Array.from({ length: ROW_COUNT }, (_, index) => ({
  id: `row-${index}`,
  name: `Row ${index}`,
}));

const APG_NAVIGATION_CASES = [
  {
    name: "ArrowLeft moves one cell left",
    key: "ArrowLeft",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX,
    cell: 1,
  },
  {
    name: "ArrowRight moves one cell right",
    key: "ArrowRight",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX,
    cell: 3,
  },
  {
    name: "ArrowUp moves one row up in the same column",
    key: "ArrowUp",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX - 1,
    cell: ORIGIN_CELL_INDEX,
  },
  {
    name: "ArrowDown moves one row down in the same column",
    key: "ArrowDown",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX + 1,
    cell: ORIGIN_CELL_INDEX,
  },
  {
    name: "Home moves to the first cell of the row",
    key: "Home",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX,
    cell: 0,
  },
  {
    name: "End moves to the last cell of the row",
    key: "End",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX,
    cell: LAST_CELL_INDEX,
  },
  {
    name: "Ctrl+Home moves to the first cell of the grid",
    key: "Home",
    ctrlKey: true,
    row: 0,
    cell: 0,
  },
  {
    name: "Ctrl+End moves to the last cell of the grid",
    key: "End",
    ctrlKey: true,
    row: LAST_ROW_INDEX,
    cell: LAST_CELL_INDEX,
  },
  {
    name: "PageUp moves a page of rows up in the same column",
    key: "PageUp",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX - EXPECTED_PAGE_ROWS,
    cell: ORIGIN_CELL_INDEX,
  },
  {
    name: "PageDown moves a page of rows down in the same column",
    key: "PageDown",
    ctrlKey: false,
    row: ORIGIN_ROW_INDEX + EXPECTED_PAGE_ROWS,
    cell: ORIGIN_CELL_INDEX,
  },
] as const;

function renderNavigationGrid() {
  render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns="200px 80px 80px 80px 80px"
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) => `${row.id}/${columnId}`}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

function rowCells(rowIndex: number): HTMLElement[] {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="row-${rowIndex}"]`
  );
  if (!row) {
    throw new Error(`no row rendered for index ${rowIndex}`);
  }
  return Array.from(row.querySelectorAll<HTMLElement>("[data-grid-cell]"));
}

function renderedRowIds(): (string | undefined)[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>("[data-grid-row]")
  ).map((row) => row.dataset.gridRowId);
}

function cellAt(rowIndex: number, cellIndex: number): HTMLElement {
  const cell = rowCells(rowIndex)[cellIndex];
  if (!cell) {
    throw new Error(`no cell ${cellIndex} in row ${rowIndex}`);
  }
  return cell;
}

function focusCell(cell: HTMLElement): void {
  act(() => cell.focus());
}

describe("GridTableV2 APG navigation keys", () => {
  it.each(APG_NAVIGATION_CASES)("$name", ({ key, ctrlKey, row, cell }) => {
    renderNavigationGrid();
    const origin = cellAt(ORIGIN_ROW_INDEX, ORIGIN_CELL_INDEX);
    focusCell(origin);

    fireEvent.keyDown(origin, { key, ctrlKey });

    expect(document.activeElement).toBe(cellAt(row, cell));
  });

  it("clamps a page jump to the grid rather than running off it", () => {
    renderNavigationGrid();
    const nearTop = cellAt(1, ORIGIN_CELL_INDEX);
    focusCell(nearTop);
    fireEvent.keyDown(nearTop, { key: "PageUp" });
    expect(document.activeElement).toBe(cellAt(0, ORIGIN_CELL_INDEX));

    const nearBottom = cellAt(LAST_ROW_INDEX - 1, ORIGIN_CELL_INDEX);
    focusCell(nearBottom);
    fireEvent.keyDown(nearBottom, { key: "PageDown" });
    expect(document.activeElement).toBe(
      cellAt(LAST_ROW_INDEX, ORIGIN_CELL_INDEX)
    );
  });

  it("claims Home on a row's first cell instead of letting the host scroll", () => {
    renderNavigationGrid();
    const firstCell = cellAt(ORIGIN_ROW_INDEX, 0);
    focusCell(firstCell);

    const notDefaultPrevented = fireEvent.keyDown(firstCell, { key: "Home" });

    expect(notDefaultPrevented).toBe(false);
    expect(document.activeElement).toBe(firstCell);
  });

  it("leaves a Ctrl chord the grid does not claim to the browser", () => {
    renderNavigationGrid();
    const origin = cellAt(ORIGIN_ROW_INDEX, ORIGIN_CELL_INDEX);
    focusCell(origin);

    fireEvent.keyDown(origin, { key: "ArrowDown", ctrlKey: true });
    expect(document.activeElement).toBe(origin);

    fireEvent.keyDown(origin, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      cellAt(ORIGIN_ROW_INDEX + 1, ORIGIN_CELL_INDEX)
    );
  });
});

describe("GridTableV2 cell-entry model", () => {
  function renderEntryGrid() {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 2)}
        leadingLabel="Name"
        renderCell={(_columnId, row) => (
          <button type="button">{`Edit ${row.name}`}</button>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
  }

  it.each(["Enter", "F2"])(
    "%s moves focus from the cell into its control",
    (key) => {
      renderEntryGrid();
      const cell = cellAt(0, 1);
      focusCell(cell);
      expect(document.activeElement).toBe(cell);

      fireEvent.keyDown(cell, { key });

      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Edit Row 0" })
      );
    }
  );

  it("Escape returns focus from the control to its cell", () => {
    renderEntryGrid();
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const control = screen.getByRole("button", { name: "Edit Row 0" });
    expect(document.activeElement).toBe(control);

    const notDefaultPrevented = fireEvent.keyDown(control, { key: "Escape" });

    expect(notDefaultPrevented).toBe(false);
    expect(document.activeElement).toBe(cell);
  });

  it("leaves Escape to a text field inside the cell", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => (
          <input aria-label="Rename row" defaultValue="draft" />
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const field = screen.getByRole("textbox", { name: "Rename row" });
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: "Escape" });

    expect(document.activeElement).toBe(field);
  });

  it("leaves the entry key alone for a cell holding no control", () => {
    renderEntryGrid();
    const leadCell = cellAt(0, 0);
    focusCell(leadCell);

    const notDefaultPrevented = fireEvent.keyDown(leadCell, { key: "Enter" });

    expect(notDefaultPrevented).toBe(true);
    expect(document.activeElement).toBe(leadCell);
  });
});

describe("GridTableV2 cell entry does not strand focus", () => {
  function SelfReplacingControl() {
    const [replaced, setReplaced] = useState(false);
    if (replaced) {
      return <span>replaced</span>;
    }
    return (
      <button onClick={() => setReplaced(true)} type="button">
        Open editor
      </button>
    );
  }

  it("returns focus to the cell when the entered control unmounts", async () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => <SelfReplacingControl />}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const control = screen.getByRole("button", { name: "Open editor" });
    expect(document.activeElement).toBe(control);

    fireEvent.click(control);

    expect(screen.getByText("replaced")).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(cell));
    expect(document.activeElement).not.toBe(document.body);
  });

  function InlineFieldEditor() {
    const [editing, setEditing] = useState(false);
    if (editing) {
      return (
        <input
          aria-label="Rename row"
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              setEditing(false);
            }
          }}
        />
      );
    }
    return (
      <button onClick={() => setEditing(true)} type="button">
        Open editor
      </button>
    );
  }

  it("stays armed for a second unmount after it restores focus once", async () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => <InlineFieldEditor />}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });

    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    await waitFor(() => expect(document.activeElement).toBe(cell));

    const field = screen.getByRole("textbox", { name: "Rename row" });
    focusCell(field);

    fireEvent.keyDown(field, { key: "Enter" });

    await waitFor(() => expect(document.activeElement).toBe(cell));
    expect(document.activeElement).not.toBe(document.body);
  });

  it("stops guarding once the user leaves the cell by another route", async () => {
    render(
      <>
        <button type="button">Elsewhere</button>
        <GridTableV2<Row>
          columns={[{ id: "alpha", label: "Alpha" }]}
          getRowId={(row) => row.id}
          gridTemplateColumns="200px 120px"
          items={ROWS.slice(0, 1)}
          leadingLabel="Name"
          renderCell={() => <SelfReplacingControl />}
          renderLead={(row) => <span>{row.name}</span>}
        />
      </>
    );
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Open editor" })
    );

    const outside = screen.getByRole("button", { name: "Elsewhere" });
    focusCell(outside);
    act(() => outside.blur());
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));

    await waitFor(() => expect(screen.getByText("replaced")).toBeVisible());
    expect(document.activeElement).toBe(document.body);
  });
});

describe("GridTableV2 cell entry can always be left", () => {
  function renderGridWithPersistentField() {
    return render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => <input aria-label="Filter alpha" />}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
  }

  it("F2 returns focus to the cell from a field that keeps its own Escape", () => {
    renderGridWithPersistentField();
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const field = screen.getByRole("textbox", { name: "Filter alpha" });
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: "Escape" });
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: "F2" });

    expect(document.activeElement).toBe(cell);
  });

  it("and the cell navigates again once F2 has left the field", () => {
    renderGridWithPersistentField();
    const cell = cellAt(0, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const field = screen.getByRole("textbox", { name: "Filter alpha" });
    fireEvent.keyDown(field, { key: "F2" });

    fireEvent.keyDown(cell, { key: "ArrowLeft" });

    expect(document.activeElement).toBe(cellAt(0, 0));
  });
});

describe("GridTableV2 cell entry survives its own row being removed", () => {
  function DeletableGrid() {
    const [rows, setRows] = useState(ROWS.slice(0, 3));
    return (
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={rows}
        leadingLabel="Name"
        renderCell={(_columnId, row) => (
          <button
            onClick={() =>
              setRows((current) =>
                current.filter((candidate) => candidate.id !== row.id)
              )
            }
            type="button"
          >
            {`Delete ${row.name}`}
          </button>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
  }

  it("hands focus to the row that took the removed one's place", async () => {
    render(<DeletableGrid />);
    const cell = cellAt(1, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });
    const remove = screen.getByRole("button", { name: "Delete Row 1" });
    expect(document.activeElement).toBe(remove);

    fireEvent.click(remove);

    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement).toBe(cellAt(2, 1));
    expect(renderedRowIds()).toEqual(["row-0", "row-2"]);
  });

  it("falls back to the new last row when the removed row was last", async () => {
    render(<DeletableGrid />);
    const cell = cellAt(2, 1);
    focusCell(cell);
    fireEvent.keyDown(cell, { key: "Enter" });

    fireEvent.click(screen.getByRole("button", { name: "Delete Row 2" }));

    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement).toBe(cellAt(1, 1));
    expect(renderedRowIds()).toEqual(["row-0", "row-1"]);
  });
});

describe("GridTableV2 cell entry declines an unfocusable target", () => {
  it("leaves the key alone when the primary editor cannot take focus", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => (
          <button data-grid-primary-editor="" disabled type="button">
            Unavailable
          </button>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cell = cellAt(0, 1);
    focusCell(cell);

    const notDefaultPrevented = fireEvent.keyDown(cell, { key: "Enter" });

    expect(notDefaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell);
  });

  it("still enters a cell whose primary editor CAN take focus", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={() => (
          <button data-grid-primary-editor="" type="button">
            Available
          </button>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cell = cellAt(0, 1);
    focusCell(cell);

    const notDefaultPrevented = fireEvent.keyDown(cell, { key: "Enter" });

    expect(notDefaultPrevented).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Available" })
    );
  });
});

describe("GridTableV2 leading utility cell", () => {
  function FavoriteGrid() {
    const [favorited, setFavorited] = useState(false);
    return (
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="36px 200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        renderCell={(_columnId, row) => row.name}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => (
          <TableFavoriteCell
            favorited={favorited}
            itemLabel="Row 0"
            onFavoriteChange={setFavorited}
          />
        )}
      />
    );
  }

  it("is the grid's entry point and navigates like any other cell", () => {
    render(<FavoriteGrid />);
    const star = screen.getByRole("button", { name: "Add Row 0 to favorites" });
    const utilityCell = star.closest<HTMLElement>("[data-grid-cell]");
    expect(utilityCell).toBe(cellAt(0, 0));
    expect(utilityCell).toHaveAttribute("aria-colindex", "1");

    expect(utilityCell?.tabIndex).toBe(0);
    expect(
      document.querySelectorAll('[data-grid-cell][tabindex="0"]')
    ).toHaveLength(1);

    const leadCell = cellAt(0, 1);
    focusCell(leadCell);
    fireEvent.keyDown(leadCell, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(utilityCell);
  });

  it("reads differently entered than merely navigated to", () => {
    render(<FavoriteGrid />);
    const utilityCell = cellAt(0, 0);
    const star = screen.getByRole("button", { name: "Add Row 0 to favorites" });

    expect(star.className).toContain(TABLE_FAVORITE_FOCUS_FILL_CLASS);
    expect(utilityCell.className).not.toContain(
      TABLE_FAVORITE_FOCUS_FILL_CLASS
    );
  });

  it("gives the utility column a header, so every later header still pairs with its own body cells", () => {
    render(<FavoriteGrid />);
    const headers = screen.getAllByRole("columnheader");

    expect(headers).toHaveLength(3);
    expect(headers[0]).toHaveAccessibleName("Actions");
    expect(headers[0]).toHaveAttribute("aria-colindex", "1");

    expect(headers[1]).toHaveAttribute("aria-colindex", "2");
    expect(cellAt(0, 1)).toHaveAttribute("aria-colindex", "2");
  });

  it("lets a caller name the utility column", () => {
    render(
      <GridTableV2<Row>
        columns={[{ id: "alpha", label: "Alpha" }]}
        getRowId={(row) => row.id}
        gridTemplateColumns="36px 200px 120px"
        items={ROWS.slice(0, 1)}
        leadingLabel="Name"
        leadingUtilityLabel="Favorite"
        renderCell={(_columnId, row) => row.name}
        renderLead={(row) => <span>{row.name}</span>}
        renderLeadingUtility={() => (
          <TableFavoriteCell
            favorited={false}
            itemLabel="Row 0"
            onFavoriteChange={() => {}}
          />
        )}
      />
    );

    expect(screen.getAllByRole("columnheader")[0]).toHaveAccessibleName(
      "Favorite"
    );
  });

  it("favorites a row from the keyboard through the entry model", () => {
    render(<FavoriteGrid />);
    const utilityCell = cellAt(0, 0);
    focusCell(utilityCell);

    fireEvent.keyDown(utilityCell, { key: "Enter" });
    const star = screen.getByRole("button", { name: "Add Row 0 to favorites" });
    expect(document.activeElement).toBe(star);
    expect(star).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(star);

    const pressed = screen.getByRole("button", {
      name: "Remove Row 0 from favorites",
    });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
  });
});
