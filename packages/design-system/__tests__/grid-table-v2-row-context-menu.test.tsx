import { ContextMenuItem } from "@closedloop-ai/design-system/components/ui/context-menu";
import {
  GridTableV2,
  type GridTableV2Column,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import type { RowContextMenuRenderer } from "@closedloop-ai/design-system/components/ui/row-context-menu";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string; status: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha", status: "Active" },
  { id: "2", name: "Beta", status: "Draft" },
];
const STATUS: GridTableV2Column[] = [{ id: "status", label: "Status" }];

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {
      // jsdom has no layout; Radix focuses the first item.
    };
  }
});

/** The column layout keeps a data column; the one-column layout has none. */
const LAYOUTS = [
  {
    columns: STATUS,
    mode: "expanded",
    name: "column layout",
    template: "minmax(200px, 1fr) 120px",
  },
  {
    columns: [],
    mode: "compact",
    name: "one-column layout",
    template: "minmax(200px, 1fr)",
  },
] as const;

function renderGrid(
  layout: (typeof LAYOUTS)[number],
  renderRowContextMenu?: RowContextMenuRenderer<Row>,
  onRowSelectionToggle?: (row: Row) => void,
  renderLead: (row: Row) => React.ReactNode = (row) => <span>{row.name}</span>
) {
  const view = (rows: Row[]) => (
    <GridTableV2<Row>
      columns={[...layout.columns]}
      getRowId={(row) => row.id}
      gridTemplateColumns={layout.template}
      isRowSelected={onRowSelectionToggle ? () => false : undefined}
      items={rows}
      leadingLabel="Artifact"
      mode={layout.mode}
      onRowSelectionToggle={onRowSelectionToggle}
      renderCell={(_columnId, row) => row.status}
      renderLead={renderLead}
      renderRowContextMenu={renderRowContextMenu}
    />
  );
  const { rerender } = render(view(ROWS));
  return (rows: Row[]) => rerender(view(rows));
}

function rowElement(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Missing grid row ${id}`);
  }
  return row;
}

function menuFor(row: Row) {
  return <ContextMenuItem>{`Delete ${row.name}`}</ContextMenuItem>;
}

describe.each(LAYOUTS)(
  "GridTableV2 row context menu, $name (ISS-14491)",
  (layout) => {
    it("opens the right-clicked row's menu and claims the browser's menu", () => {
      renderGrid(layout, menuFor);
      expect(rowElement("2")).toBeInTheDocument();
      expect(screen.queryByRole("menu")).toBeNull();
      const event = fireEvent.contextMenu(rowElement("2"));
      expect(event).toBe(false);
      expect(
        screen.getByRole("menuitem", { name: "Delete Beta" })
      ).toBeInTheDocument();
    });

    it("uses the current row for an action after the backing data refreshes", () => {
      const onDelete = vi.fn();
      const rerenderRows = renderGrid(layout, (row) => (
        <ContextMenuItem onSelect={() => onDelete(row.status)}>
          Delete
        </ContextMenuItem>
      ));
      fireEvent.contextMenu(rowElement("1"));
      rerenderRows(ROWS.map((row) => ({ ...row, status: "Updated" })));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      expect(onDelete).toHaveBeenCalledExactlyOnceWith("Updated");
    });

    it("ISS-14491 AC-2 opens the pen context menu and claims the browser event", () => {
      renderGrid(layout, menuFor);
      const row = rowElement("1");
      fireEvent.pointerDown(row, { pointerType: "pen" });
      expect(fireEvent.contextMenu(row)).toBe(false);
      expect(
        screen.getByRole("menuitem", { name: "Delete Alpha" })
      ).toBeInTheDocument();
    });

    it("keeps the browser's menu on a row whose menu is empty", () => {
      renderGrid(layout, () => null);
      expect(rowElement("1")).toBeInTheDocument();
      expect(fireEvent.contextMenu(rowElement("1"))).toBe(true);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it.each([
      { key: "F10", shiftKey: true, name: "Shift+F10" },
      { key: "ContextMenu", shiftKey: false, name: "the Menu key" },
    ])(
      "Q-013 opens the focused row's menu with $name and returns focus on Escape",
      async ({ key, shiftKey }) => {
        renderGrid(layout, menuFor);
        const cell = within(rowElement("1")).getAllByRole("gridcell")[0];
        if (!cell) {
          throw new Error("Missing a focusable cell");
        }
        cell.focus();
        const keydown = fireEvent.keyDown(cell, { key, shiftKey });
        expect(keydown).toBe(false);
        const item = screen.getByRole("menuitem", { name: "Delete Alpha" });
        expect(item).toBeInTheDocument();
        fireEvent.keyDown(item, { key: "Escape" });
        expect(screen.queryByRole("menu")).toBeNull();
        await waitFor(() => expect(document.activeElement).toBe(cell));
      }
    );

    it("Q-013 adds no other key: F10 alone and a period open nothing", () => {
      renderGrid(layout, menuFor);
      const cell = within(rowElement("1")).getAllByRole("gridcell")[0];
      if (!cell) {
        throw new Error("Missing a focusable cell");
      }
      expect(fireEvent.keyDown(cell, { key: "F10" })).toBe(true);
      expect(fireEvent.keyDown(cell, { key: "." })).toBe(true);
      expect(screen.queryByRole("menu")).toBeNull();
    });
  }
);

describe("GridTableV2 row context menu inside a text field (ISS-14491)", () => {
  it("keeps the browser's text menu for a right-click and Shift+F10 in an input", () => {
    const onMenu = vi.fn(menuFor);
    render(
      <GridTableV2<Row>
        columns={[...STATUS]}
        getRowId={(row) => row.id}
        gridTemplateColumns="minmax(200px, 1fr) 120px"
        items={ROWS}
        leadingLabel="Artifact"
        mode="expanded"
        renderCell={(_columnId, row) => (
          <input aria-label={`Rename ${row.name}`} defaultValue={row.name} />
        )}
        renderLead={(row) => <span>{row.name}</span>}
        renderRowContextMenu={onMenu}
      />
    );
    const input = screen.getByRole("textbox", { name: "Rename Alpha" });
    expect(fireEvent.contextMenu(input)).toBe(true);
    expect(fireEvent.keyDown(input, { key: "F10", shiftKey: true })).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

/** One touch press held at a point, then the long-press delay. */
function holdTouch(row: HTMLElement, move?: { x: number; y: number }) {
  fireEvent.pointerDown(row, {
    clientX: 20,
    clientY: 20,
    pointerId: 7,
    pointerType: "touch",
  });
  if (move) {
    fireEvent.pointerMove(row, {
      clientX: move.x,
      clientY: move.y,
      pointerId: 7,
      pointerType: "touch",
    });
  }
  act(() => {
    vi.advanceTimersByTime(500);
  });
}

describe.each(LAYOUTS)(
  "GridTableV2 row touch long-press, $name (ISS-14491 Q-012)",
  (layout) => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("opens the pressed row's menu and leaves the selection alone", () => {
      vi.useFakeTimers();
      const onToggle = vi.fn();
      renderGrid(layout, menuFor, onToggle);
      holdTouch(rowElement("2"));
      expect(
        screen.getByRole("menuitem", { name: "Delete Beta" })
      ).toBeInTheDocument();
      expect(onToggle).not.toHaveBeenCalled();
    });

    it("opens the menu from a linked title and consumes the held press's click", () => {
      vi.useFakeTimers();
      const onToggle = vi.fn();
      const onNavigate = vi.fn();
      renderGrid(layout, menuFor, onToggle, (row) => (
        <a href={`#artifact-${row.id}`} onClick={onNavigate}>
          {row.name}
        </a>
      ));
      const link = screen.getByRole("link", { name: "Beta" });
      holdTouch(link);
      expect(
        screen.getByRole("menuitem", { name: "Delete Beta" })
      ).toBeInTheDocument();
      fireEvent.pointerUp(link, { pointerId: 7, pointerType: "touch" });
      expect(fireEvent.click(link)).toBe(false);
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onToggle).not.toHaveBeenCalled();
    });

    it("leaves a short tap on the linked title to the link", () => {
      vi.useFakeTimers();
      const onToggle = vi.fn();
      renderGrid(layout, menuFor, onToggle, (row) => (
        <a href={`#artifact-${row.id}`}>{row.name}</a>
      ));
      const link = screen.getByRole("link", { name: "Beta" });
      fireEvent.pointerDown(link, { pointerId: 7, pointerType: "touch" });
      fireEvent.pointerUp(link, { pointerId: 7, pointerType: "touch" });
      act(() => vi.advanceTimersByTime(500));
      expect(fireEvent.click(link)).toBe(true);
      expect(screen.queryByRole("menu")).toBeNull();
      expect(onToggle).not.toHaveBeenCalled();
    });

    it("opens nothing when the finger moves past the tolerance", () => {
      vi.useFakeTimers();
      const onToggle = vi.fn();
      renderGrid(layout, menuFor, onToggle);
      expect(rowElement("1")).toBeInTheDocument();
      holdTouch(rowElement("1"), { x: 60, y: 20 });
      expect(screen.queryByRole("menu")).toBeNull();
      expect(onToggle).not.toHaveBeenCalled();
    });

    it("claims the touch contextmenu a long-press raises", () => {
      renderGrid(layout, menuFor);
      expect(rowElement("1")).toBeInTheDocument();
      const row = rowElement("1");
      fireEvent.pointerDown(row, { pointerId: 3, pointerType: "touch" });
      expect(fireEvent.contextMenu(row)).toBe(false);
      expect(screen.queryByRole("menu")).toBeNull();
    });

    it("turns off text selection and the iOS callout for a coarse pointer, but not in text fields", () => {
      renderGrid(layout, menuFor);
      const classes = rowElement("1").classList;
      expect(classes).toContain("pointer-coarse:select-none");
      expect(classes).toContain("pointer-coarse:[-webkit-touch-callout:none]");
      expect(classes).toContain("pointer-coarse:[&_input]:select-text");
      expect(classes).toContain("pointer-coarse:[&_textarea]:select-text");
    });
  }
);

describe.each(LAYOUTS)(
  "GridTableV2 row touch long-press during a selection, $name (ISS-14491 Q-012)",
  (layout) => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      { name: "a selected row", rowId: "1" },
      { name: "an unselected row", rowId: "2" },
    ])("opens $name's menu and changes no selection", ({ rowId }) => {
      vi.useFakeTimers();
      const onToggle = vi.fn();
      render(
        <GridTableV2<Row>
          columns={[...layout.columns]}
          getRowId={(row) => row.id}
          gridTemplateColumns={layout.template}
          isRowSelected={(row) => row.id === "1"}
          items={ROWS}
          leadingLabel="Artifact"
          mode={layout.mode}
          onRowSelectionToggle={onToggle}
          renderCell={(_columnId, row) => row.status}
          renderLead={(row) => <span>{row.name}</span>}
          renderRowContextMenu={menuFor}
        />
      );
      holdTouch(rowElement(rowId));
      expect(screen.getByRole("menu")).toBeInTheDocument();
      expect(onToggle).not.toHaveBeenCalled();
      expect(rowElement("1")).toHaveAttribute("aria-selected", "true");
      expect(rowElement("2")).toHaveAttribute("aria-selected", "false");
    });
  }
);

describe("GridTableV2 row touch long-press without a menu (ISS-14491 Q-012)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps long-press-to-select in the one-column layout", () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const oneColumn = LAYOUTS[1];
    renderGrid(oneColumn, () => null, onToggle);
    expect(rowElement("2")).toBeInTheDocument();
    holdTouch(rowElement("2"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenCalledWith(ROWS[1]);
  });

  it("selects nothing in the column layout, as before", () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    const columns = LAYOUTS[0];
    renderGrid(columns, () => null, onToggle);
    expect(rowElement("2")).toBeInTheDocument();
    holdTouch(rowElement("2"));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("preserves text selection and the native callout in a wide grid without a menu", () => {
    renderGrid(LAYOUTS[0]);
    const classes = rowElement("1").classList;
    expect(classes).not.toContain("pointer-coarse:select-none");
    expect(classes).not.toContain(
      "pointer-coarse:[-webkit-touch-callout:none]"
    );
  });
});

function firstCell(row: HTMLElement): HTMLElement {
  const cell = within(row).getAllByRole("gridcell")[0];
  if (!cell) {
    throw new Error("Missing a focusable cell");
  }
  return cell;
}

function releaseTap(cell: HTMLElement): boolean {
  const focuses = fireEvent.mouseDown(cell);
  if (focuses) {
    act(() => cell.focus());
  }
  fireEvent.mouseUp(cell);
  fireEvent.click(cell);
  return focuses;
}

function tapTouch(row: HTMLElement, pointerId: number): boolean {
  fireEvent.pointerDown(row, { pointerId, pointerType: "touch" });
  fireEvent.pointerUp(row, { pointerId, pointerType: "touch" });
  return releaseTap(firstCell(row));
}

function renderSelectingGrid(onToggle: (row: Row) => void) {
  return render(
    <GridTableV2<Row>
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(200px, 1fr)"
      isRowSelected={(row) => row.id === "1"}
      items={ROWS}
      leadingLabel="Artifact"
      mode="compact"
      onRowSelectionToggle={onToggle}
      renderCell={(_columnId, row) => row.status}
      renderLead={(row) => <span>{row.name}</span>}
      renderRowContextMenu={menuFor}
    />
  );
}

describe("GridTableV2 row touch release after a long-press (ISS-15154)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(LAYOUTS)(
    "keeps the menu open through the held touch's release tap, $name",
    (layout) => {
      vi.useFakeTimers();
      renderGrid(layout, menuFor);
      const row = rowElement("2");
      holdTouch(row);
      expect(screen.getByRole("menu")).toBeInTheDocument();
      fireEvent.pointerUp(row, { pointerId: 7, pointerType: "touch" });
      expect(releaseTap(firstCell(row))).toBe(false);
      expect(screen.getByRole("menu")).toBeInTheDocument();
    }
  );

  it("lets a later tap focus and select its row", () => {
    vi.useFakeTimers();
    const onToggle = vi.fn();
    renderSelectingGrid(onToggle);
    const row = rowElement("2");
    holdTouch(row);
    fireEvent.pointerUp(row, { pointerId: 7, pointerType: "touch" });
    releaseTap(firstCell(row));
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onToggle).not.toHaveBeenCalled();
    expect(tapTouch(row, 8)).toBe(true);
    expect(document.activeElement).toBe(firstCell(row));
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(ROWS[1]);
  });

  it("leaves a plain tap with no hold to focus and select its row", () => {
    const onToggle = vi.fn();
    renderSelectingGrid(onToggle);
    const row = rowElement("2");
    expect(tapTouch(row, 8)).toBe(true);
    expect(document.activeElement).toBe(firstCell(row));
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(ROWS[1]);
  });

  it("cancels the release's mousedown only once", () => {
    vi.useFakeTimers();
    renderGrid(LAYOUTS[0], menuFor);
    const row = rowElement("2");
    holdTouch(row);
    fireEvent.pointerUp(row, { pointerId: 7, pointerType: "touch" });
    expect(fireEvent.mouseDown(firstCell(row))).toBe(false);
    expect(fireEvent.mouseDown(firstCell(row))).toBe(true);
  });

  it("clears at the next press when the release raised no mousedown", () => {
    vi.useFakeTimers();
    renderGrid(LAYOUTS[0], menuFor);
    const row = rowElement("2");
    holdTouch(row);
    fireEvent.pointerUp(row, { pointerId: 7, pointerType: "touch" });
    fireEvent.pointerDown(rowElement("1"), {
      pointerId: 8,
      pointerType: "touch",
    });
    expect(fireEvent.mouseDown(firstCell(rowElement("1")))).toBe(true);
  });

  it("clears when the grid unmounts", () => {
    vi.useFakeTimers();
    renderGrid(LAYOUTS[0], menuFor);
    holdTouch(rowElement("2"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    cleanup();
    expect(fireEvent.mouseDown(document.body)).toBe(true);
  });
});
