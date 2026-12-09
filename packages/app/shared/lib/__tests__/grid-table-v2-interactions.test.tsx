import {
  GridTable,
  type GridTableColumn,
} from "@repo/design-system/components/ui/grid-table";
import {
  COLUMN_MENU_TRIGGER_CLASS,
  hasColumnMenuItems,
} from "@repo/design-system/components/ui/table-grid-column-menu";
import {
  focusCellFromRowClick,
  isInteractiveRowClickTarget,
  resolveNextGridCell,
  shouldSkipGridNavigation,
} from "@repo/design-system/lib/grid-table-navigation";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

const COLUMN_OPTIONS_NAME = /column options/;
const SECOND_GROUP_NAME = /Second/;

type Row = { id: string; name: string; owner: string };

const ROWS: Row[] = [
  { id: "r1", name: "Alpha", owner: "ana" },
  { id: "r2", name: "Bravo", owner: "ben" },
  { id: "r3", name: "Cleo", owner: "cal" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner", sortable: true, filterable: true },
  { id: "status", label: "Status", groupable: true, movable: true },
];

function renderGrid(overrides: Record<string, unknown> = {}) {
  return render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns="1fr 120px 120px"
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) =>
        columnId === "owner" ? row.owner : "Active"
      }
      renderLead={(row) => <span>{row.name}</span>}
      {...overrides}
    />
  );
}

describe("criterion 1 — every hover reveal has a focus-visible twin", () => {
  test("the column-options trigger reveals on hover AND on keyboard focus", () => {
    expect(COLUMN_MENU_TRIGGER_CLASS).toContain(
      "group-hover/header:opacity-100"
    );
    expect(COLUMN_MENU_TRIGGER_CLASS).toContain("focus-visible:opacity-100");
  });

  test("the rendered trigger actually carries those classes", () => {
    renderGrid({
      enhancedHeaderInteractions: true,
      headerActions: { onFilter: vi.fn() },
    });
    const trigger = screen.getByRole("button", {
      name: "Owner column options",
    });
    expect(trigger.className).toContain("group-hover/header:opacity-100");
    expect(trigger.className).toContain("focus-visible:opacity-100");
  });
});

describe("criterion 2 — the control stays visible while its own menu is open", () => {
  test("the trigger carries data-[state=open]:opacity-100", () => {
    expect(COLUMN_MENU_TRIGGER_CLASS).toContain(
      "data-[state=open]:opacity-100"
    );
  });
});

describe("criterion 3 — selection beats hover", () => {
  test("a selected row restates its selected background in the hover slot", () => {
    renderGrid({ isRowSelected: (row: Row) => row.id === "r2" });
    const selected = screen
      .getByText("Bravo")
      .closest("[data-grid-row]") as HTMLElement;
    expect(selected.dataset.state).toBe("selected");
    expect(selected.className).toContain("bg-primary/10");
    expect(selected.className).toContain("hover:bg-primary/10");
    expect(selected.className).not.toContain("hover:bg-muted/40");
  });

  test("an unselected row keeps the ordinary hover tint", () => {
    renderGrid({ isRowSelected: (row: Row) => row.id === "r2" });
    const other = screen
      .getByText("Alpha")
      .closest("[data-grid-row]") as HTMLElement;
    expect(other.dataset.state).toBeUndefined();
    expect(other.className).toContain("hover:bg-muted/40");
  });
});

describe("criterion 4 — click hands off to keyboard", () => {
  test("clicking a row focuses the cell that was clicked", () => {
    renderGrid({ keyboardCellNavigation: true, onRowClick: vi.fn() });
    const ownerCell = screen.getByText("ben").closest("[data-grid-cell]");
    fireEvent.click(screen.getByText("ben"));
    expect(document.activeElement).toBe(ownerCell);
  });

  test("arrow keys move focus via preventDefault + focus()", () => {
    renderGrid({ keyboardCellNavigation: true });
    const leadCell = screen
      .getByText("Alpha")
      .closest("[data-grid-cell]") as HTMLElement;
    leadCell.focus();

    const downHandled = fireEvent.keyDown(leadCell, { key: "ArrowDown" });
    expect(downHandled).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByText("Bravo").closest("[data-grid-cell]")
    );

    const right = document.activeElement as HTMLElement;
    fireEvent.keyDown(right, { key: "ArrowRight" });
    expect((document.activeElement as HTMLElement).dataset.columnId).toBe(
      "owner"
    );
  });

  test("a roving tabindex keeps exactly one cell in the tab order", () => {
    renderGrid({ keyboardCellNavigation: true });
    const tabbable = document.querySelectorAll(
      '[data-grid-cell][tabindex="0"]'
    );
    expect(tabbable).toHaveLength(1);
  });

  test("navigation is opt-in: without it the table keeps static table semantics", () => {
    renderGrid();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(document.querySelectorAll("[data-grid-cell]")).toHaveLength(0);
  });

  test("with navigation on, the table is an ARIA grid of gridcells", () => {
    renderGrid({ keyboardCellNavigation: true });
    expect(screen.getByRole("grid")).toBeTruthy();
    expect(screen.getAllByRole("gridcell").length).toBeGreaterThan(0);
  });

  test("a click on an interactive control does not trigger row activation", () => {
    const onRowClick = vi.fn();
    render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="1fr 120px 120px"
        items={ROWS}
        keyboardCellNavigation
        leadingLabel="Name"
        onRowClick={onRowClick}
        renderCell={(columnId, row) =>
          columnId === "owner" ? (
            <button type="button">{row.owner}</button>
          ) : (
            "Active"
          )
        }
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "ben" }));
    expect(onRowClick).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Bravo"));
    expect(onRowClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "r2" })
    );
  });
});

describe("criterion 4 — the navigation primitives in isolation", () => {
  test("arrow navigation stops at the grid's edges rather than wrapping", () => {
    renderGrid({ keyboardCellNavigation: true });
    const firstLead = screen
      .getByText("Alpha")
      .closest("[data-grid-cell]") as HTMLElement;
    expect(resolveNextGridCell(firstLead, "ArrowUp")).toBeNull();
    expect(resolveNextGridCell(firstLead, "ArrowLeft")).toBeNull();
  });

  test("a modifier chord and a text input are left to their owner", () => {
    const modifiers = { altKey: false, ctrlKey: false, metaKey: false };
    expect(shouldSkipGridNavigation("ArrowDown", null, modifiers)).toBe(false);
    expect(
      shouldSkipGridNavigation("ArrowDown", null, {
        ...modifiers,
        metaKey: true,
      })
    ).toBe(true);
    expect(shouldSkipGridNavigation("Tab", null, modifiers)).toBe(true);
    expect(
      shouldSkipGridNavigation(
        "ArrowLeft",
        document.createElement("input"),
        modifiers
      )
    ).toBe(true);
  });

  test("a row-selection surface opts a control back into row activation", () => {
    const wrapper = document.createElement("div");
    wrapper.innerHTML =
      '<div data-row-selection-surface><input type="checkbox" /></div>';
    const checkbox = wrapper.querySelector("input") as HTMLElement;
    expect(isInteractiveRowClickTarget(checkbox)).toBe(false);
  });

  test("focusCellFromRowClick returns null outside a cell", () => {
    expect(focusCellFromRowClick(document.createElement("div"))).toBeNull();
  });
});

describe("criterion 6 — drag affordances", () => {
  test("the reorder grip is keyboard-reachable and the header is grabbable", () => {
    renderGrid({
      columnOrder: ["owner", "status"],
      onColumnOrderChange: vi.fn(),
    });
    const grip = screen.getByRole("button", {
      name: "Reorder Owner column, use arrow keys",
    });
    expect(grip.className).toContain("pointer-events-none");
    expect(grip.className).toContain("focus-visible:opacity-100");
    const header = screen.getByRole("columnheader", { name: "Owner" });
    expect(header.className).toContain("cursor-grab");
    expect(header.className).toContain("active:cursor-grabbing");
  });

  test("the dragged header fades and the drop target rules", () => {
    renderGrid({
      columnOrder: ["owner", "status"],
      enhancedHeaderInteractions: true,
      onColumnOrderChange: vi.fn(),
    });
    const header = screen.getByRole("columnheader", { name: "Owner" });
    expect(header.className).toContain("transition-colors");
    const store = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "",
      getData: (type: string) => store.get(type) ?? "",
      setData: (type: string, value: string) => {
        store.set(type, value);
      },
      get types() {
        return [...store.keys()];
      },
    };
    fireEvent.dragStart(header, { dataTransfer });
    expect(header.className).toContain("opacity-45");
    fireEvent.dragEnd(header);
    expect(header.className).not.toContain("opacity-45");
  });
});

describe("the column menu never advertises an action the table cannot perform", () => {
  test("no trigger renders when the table wires no actions", () => {
    renderGrid();
    expect(
      screen.queryByRole("button", { name: COLUMN_OPTIONS_NAME })
    ).toBeNull();
  });

  test("a column that opted out of every action gets no menu", () => {
    expect(hasColumnMenuItems({ actions: { onFilter: vi.fn() } })).toBe(false);
    expect(
      hasColumnMenuItems({
        actions: { onFilter: vi.fn() },
        filterable: true,
      })
    ).toBe(true);
    expect(hasColumnMenuItems({ actions: {}, filterable: true })).toBe(false);
  });

  test("sort alone never summons a menu — the header label already sorts", () => {
    renderGrid({
      enhancedHeaderInteractions: true,
      headerActions: { onGroup: vi.fn(), onMove: vi.fn() },
    });
    expect(
      screen.queryByRole("button", { name: "Owner column options" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Status column options" })
    ).toBeTruthy();
  });
});

describe("ISS-4779 — the v2 header presentation is opt-in", () => {
  test("flag off: the sort caret is not hidden and the header does not restyle", () => {
    renderGrid({ onSort: vi.fn() });
    const header = screen.getByRole("columnheader", { name: "Owner" });
    const caret = header.querySelector("svg") as SVGElement;
    expect(caret.getAttribute("class")).not.toContain("opacity-0");
    expect(header.className).not.toContain("transition-colors");
    expect(header.className).not.toContain("group/header");
  });

  test("flag on: a sortable column hides its caret AND carries the hover scope", () => {
    renderGrid({ enhancedHeaderInteractions: true, onSort: vi.fn() });
    const header = screen.getByRole("columnheader", { name: "Owner" });
    expect(header.className).toContain("group/header");
    const caret = header.querySelector("svg") as SVGElement;
    const caretClass = caret.getAttribute("class") ?? "";
    expect(caretClass).toContain("opacity-0");
    expect(caretClass).toContain("group-hover/header:opacity-60");
    expect(caretClass).toContain("group-focus-visible/sortbtn:opacity-60");
  });

  test("flag on: the lead column follows the SAME caret rule as the data columns", () => {
    renderGrid({
      enhancedHeaderInteractions: true,
      leadingSortKey: "name",
      onSort: vi.fn(),
    });
    const leadHeader = screen.getByRole("columnheader", { name: "Name" });
    const leadCaret = leadHeader.querySelector("svg") as SVGElement;
    expect(leadCaret.getAttribute("class")).toContain("opacity-0");
    expect(leadHeader.className).toContain("group/header");
  });

  test("flag off: the resize handle keeps its pre-v2 reveal", () => {
    renderGrid({
      columnWidths: { owner: 160 },
      onColumnWidthChange: vi.fn(),
    });
    const handle = screen.getByRole("button", {
      name: "Resize Owner column, use arrow keys",
    });
    expect(handle.className).toContain("group-hover/header:opacity-100");
    expect(handle.className).not.toContain("after:bg-primary");
  });

  test("flag on: the resize hairline still reveals on HEADER hover, not only inside the strip", () => {
    renderGrid({
      columnWidths: { owner: 160 },
      enhancedHeaderInteractions: true,
      onColumnWidthChange: vi.fn(),
    });
    const handle = screen.getByRole("button", {
      name: "Resize Owner column, use arrow keys",
    });
    expect(handle.className).toContain("group-hover/header:after:opacity-40");
    expect(handle.className).toContain("hover:after:opacity-70");
  });
});

type ChordModifier = keyof Parameters<typeof shouldSkipGridNavigation>[2];

const CHORD_MODIFIERS: Record<ChordModifier, ChordModifier> = {
  altKey: "altKey",
  ctrlKey: "ctrlKey",
  metaKey: "metaKey",
};

describe("criterion 4 — the component defers keys their owner already claims", () => {
  function renderGridWithCellInput() {
    return renderGrid({
      keyboardCellNavigation: true,
      renderCell: (columnId: string, row: Row) =>
        columnId === "owner" ? (
          <input aria-label={`Edit ${row.name}`} defaultValue={row.owner} />
        ) : (
          "Active"
        ),
    });
  }

  test("an arrow key typed into a cell's text field stays with the caret", () => {
    renderGridWithCellInput();
    const field = screen.getByRole("textbox", { name: "Edit Bravo" });
    field.focus();

    const handled = fireEvent.keyDown(field, { key: "ArrowRight" });

    expect(handled).toBe(true);
    expect(document.activeElement).toBe(field);

    const statusCell = screen.getAllByText("Active")[1] as HTMLElement;
    statusCell.focus();
    fireEvent.keyDown(statusCell, { key: "ArrowDown" });
    expect(document.activeElement).not.toBe(statusCell);
  });

  test.each(Object.values(CHORD_MODIFIERS))(
    "an arrow chord holding %s stays with the browser",
    (modifier) => {
      renderGrid({ keyboardCellNavigation: true });
      const leadCell = screen
        .getByText("Alpha")
        .closest("[data-grid-cell]") as HTMLElement;
      leadCell.focus();

      const chordHandled = fireEvent.keyDown(leadCell, {
        key: "ArrowDown",
        [modifier]: true,
      });

      expect(chordHandled).toBe(true);
      expect(document.activeElement).toBe(leadCell);

      fireEvent.keyDown(leadCell, { key: "ArrowDown" });
      expect(document.activeElement).toBe(
        screen.getByText("Bravo").closest("[data-grid-cell]")
      );
    }
  );
});

describe("roving tabindex survives the focused row disappearing", () => {
  test("a data change that drops the focused row hands the tab stop back", () => {
    const { rerender } = render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="1fr 120px 120px"
        items={ROWS}
        keyboardCellNavigation
        leadingLabel="Name"
        renderCell={(columnId, row) => (columnId === "owner" ? row.owner : "—")}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const cleoCell = screen
      .getByText("Cleo")
      .closest("[data-grid-cell]") as HTMLElement;
    fireEvent.focus(cleoCell);
    expect(cleoCell.getAttribute("tabindex")).toBe("0");

    rerender(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="1fr 120px 120px"
        items={ROWS.slice(0, 2)}
        keyboardCellNavigation
        leadingLabel="Name"
        renderCell={(columnId, row) => (columnId === "owner" ? row.owner : "—")}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    expect(
      document.querySelectorAll('[data-grid-cell][tabindex="0"]')
    ).toHaveLength(1);
    expect(
      (screen.getByText("Alpha").closest("[data-grid-cell]") as HTMLElement)
        .tabIndex
    ).toBe(0);
  });

  test("collapsing the group holding the focused row hands the tab stop back", () => {
    render(
      <GridTable<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="1fr 120px 120px"
        groups={[
          { key: "g1", label: "First", items: ROWS.slice(0, 1) },
          { key: "g2", label: "Second", items: ROWS.slice(1) },
        ]}
        items={ROWS}
        keyboardCellNavigation
        leadingLabel="Name"
        renderCell={(columnId, row) => (columnId === "owner" ? row.owner : "—")}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const bravoCell = screen
      .getByText("Bravo")
      .closest("[data-grid-cell]") as HTMLElement;
    fireEvent.focus(bravoCell);
    expect(bravoCell.getAttribute("tabindex")).toBe("0");

    fireEvent.click(screen.getByRole("button", { name: SECOND_GROUP_NAME }));
    expect(screen.queryByText("Bravo")).toBeNull();
    expect(
      document.querySelectorAll('[data-grid-cell][tabindex="0"]')
    ).toHaveLength(1);
  });
});

describe("criterion 4 — the APG keys reach GridTable too", () => {
  function cellsOfRow(rowText: string): HTMLElement[] {
    const row = screen.getByText(rowText).closest("[data-grid-row]");
    if (!row) {
      throw new Error(`no rendered row for ${rowText}`);
    }
    return Array.from(row.querySelectorAll<HTMLElement>("[data-grid-cell]"));
  }

  test("Ctrl+Home leaves the row for the grid's own first cell", () => {
    renderGrid({ keyboardCellNavigation: true });
    const middleRowCells = cellsOfRow("Bravo");
    const origin = middleRowCells[1] as HTMLElement;
    origin.focus();

    fireEvent.keyDown(origin, { key: "Home", ctrlKey: true });

    expect(document.activeElement).toBe(cellsOfRow("Alpha")[0]);
    expect(document.activeElement).not.toBe(middleRowCells[0]);
  });

  test("Home without the chord stays inside the pressed row", () => {
    renderGrid({ keyboardCellNavigation: true });
    const middleRowCells = cellsOfRow("Bravo");
    const origin = middleRowCells[1] as HTMLElement;
    origin.focus();

    fireEvent.keyDown(origin, { key: "Home" });

    expect(document.activeElement).toBe(middleRowCells[0]);
  });

  test("Enter moves focus into a cell's control, Escape brings it back", () => {
    renderGrid({
      keyboardCellNavigation: true,
      renderCell: (columnId: string, row: Row) =>
        columnId === "owner" ? (
          <button type="button">{`Edit ${row.name}`}</button>
        ) : (
          "Active"
        ),
    });
    const ownerCell = screen
      .getByRole("button", { name: "Edit Bravo" })
      .closest("[data-grid-cell]") as HTMLElement;
    ownerCell.focus();
    expect(document.activeElement).toBe(ownerCell);

    fireEvent.keyDown(ownerCell, { key: "Enter" });
    const control = screen.getByRole("button", { name: "Edit Bravo" });
    expect(document.activeElement).toBe(control);

    fireEvent.keyDown(control, { key: "Escape" });
    expect(document.activeElement).toBe(ownerCell);
  });
});
