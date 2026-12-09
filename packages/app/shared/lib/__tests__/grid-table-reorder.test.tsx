import {
  GridTable,
  type GridTableColumn,
} from "@repo/design-system/components/ui/grid-table";
import { TableGridHeaderAlign } from "@repo/design-system/components/ui/table-grid-header";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string };

const ROWS: Row[] = [
  { id: "1", name: "Alpha" },
  { id: "2", name: "Beta" },
];

const COLUMNS: GridTableColumn[] = [
  { id: "owner", label: "Owner" },
  { id: "status", label: "Status" },
];

const GRID_TEMPLATE = "minmax(200px, 1fr) 120px 120px";

const RE_REORDER_HANDLE = /^Reorder .+ column, use arrow keys$/;

const DEFAULT_CELL_PL = "pl-3";

function renderGrid(columnOrder: string[], endAlignedIds: string[] = []) {
  const columns = COLUMNS.map((column) =>
    endAlignedIds.includes(column.id)
      ? { ...column, headerAlign: TableGridHeaderAlign.End }
      : column
  );
  return render(
    <GridTable<Row>
      columnOrder={columnOrder}
      columns={columns}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      onColumnOrderChange={() => {}}
      renderCell={(columnId, row) => (
        <span>
          {columnId}:{row.name}
        </span>
      )}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

describe("GridTable reorder handles — empty (natural) columnOrder", () => {
  it("renders a drag handle per data column when columnOrder is empty", () => {
    renderGrid([]);
    const handles = screen.getAllByRole("button", { name: RE_REORDER_HANDLE });
    expect(handles).toHaveLength(2);
    expect(
      screen.getByRole("button", {
        name: "Reorder Owner column, use arrow keys",
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Reorder Status column, use arrow keys",
      })
    ).toBeInTheDocument();
  });

  it("still renders handles for an explicit non-empty order", () => {
    renderGrid(["status", "owner"]);
    expect(
      screen.getAllByRole("button", { name: RE_REORDER_HANDLE })
    ).toHaveLength(2);
  });
});

describe("GridTable reorder grip — reserves NO column (ISS-5812)", () => {
  it("charges a reorderable column's header and data cells the same left padding as a non-reorderable column's", () => {
    const reorderable = renderGrid([]);
    const plainCells =
      renderStaticGrid().container.querySelectorAll<HTMLElement>(
        `[data-column-id="${COLUMNS[0].id}"]`
      );
    const baseline = resolveSpacingToken(plainCells[0], RE_PADDING_LEFT);
    expect(baseline).not.toBeNull();
    expect(plainCells.length).toBe(ROWS.length + 1);

    const ownerCells = reorderable.container.querySelectorAll<HTMLElement>(
      `[data-column-id="${COLUMNS[0].id}"]`
    );
    const headerCells = [...ownerCells].filter((cell) =>
      cell.querySelector('button[aria-label^="Reorder"]')
    );
    const dataCells = [...ownerCells].filter(
      (cell) => !cell.querySelector('button[aria-label^="Reorder"]')
    );
    expect(headerCells).toHaveLength(1);
    expect(dataCells).toHaveLength(ROWS.length);

    for (const cell of ownerCells) {
      expect(resolveSpacingToken(cell, RE_PADDING_LEFT)).toBe(baseline);
    }
  });

  it("gives every reorderable column the same left padding, so no grid is indented by its grips", () => {
    const { container } = renderGrid([]);
    const paddings = COLUMNS.flatMap((column) => {
      const cells = container.querySelectorAll<HTMLElement>(
        `[data-column-id="${column.id}"]`
      );
      return [...cells].map((cell) =>
        resolveSpacingToken(cell, RE_PADDING_LEFT)
      );
    });
    expect(paddings.length).toBe(COLUMNS.length * (ROWS.length + 1));
    expect(new Set(paddings).size).toBe(1);
  });

  it("leaves non-reorderable cells on the default pl-3 — unchanged by the grip", () => {
    const { container } = renderStaticGrid();
    const statusCells = container.querySelectorAll<HTMLElement>(
      '[data-column-id="status"]'
    );
    expect(statusCells).toHaveLength(ROWS.length + 1);
    for (const cell of statusCells) {
      expect(cell.classList.contains(DEFAULT_CELL_PL)).toBe(true);
      expect(cell.querySelector('button[aria-label^="Reorder"]')).toBeNull();
    }
  });
});

const TAILWIND_SPACING_STEP_PX = 4;
const TAILWIND_PX_STOP = "px";
const TAILWIND_PX_STOP_WIDTH_PX = 1;
const RE_LEFT_OFFSET = /^(-?)left-(px|\d+(?:\.\d+)?)$/;
const RE_RIGHT_OFFSET = /^(-?)right-(px|\d+(?:\.\d+)?)$/;
const BORDER_LEFT_CLASS = "border-l";
const BORDER_LEFT_WIDTH_PX = 1;
const RE_SIZE = /^size-(\d+(?:\.\d+)?)$/;
const RE_WIDTH = /^w-(\d+(?:\.\d+)?)$/;
const RE_PADDING_LEFT = /^pl-(\d+(?:\.\d+)?)$/;
const RE_HEIGHT = /^h-(\d+(?:\.\d+)?)$/;
const RE_VIEW_BOX_SEPARATOR = /\s+/;

const MIN_HIT_BOX_PX = 24;

const MAX_GUTTER_CENTRE_DRIFT_PX = 1.5;

const MIN_RESIZE_HIT_WIDTH_PX = 12;

function spacingToPx(step: string): number {
  if (step === TAILWIND_PX_STOP) {
    return TAILWIND_PX_STOP_WIDTH_PX;
  }
  return Number.parseFloat(step) * TAILWIND_SPACING_STEP_PX;
}

function resolveSpacingToken(
  element: HTMLElement | SVGElement,
  pattern: RegExp
): number | null {
  for (const token of element.classList) {
    const match = pattern.exec(token);
    if (match) {
      const value = spacingToPx(match.at(-1) as string);
      return match[1] === "-" ? -value : value;
    }
  }
  return null;
}

type GripGeometry = {
  box: [number, number];
  glyph: [number, number];
  ink: [number, number];
  labelStartX: number;
};

function resolveGripGeometry(headerCell: HTMLElement): GripGeometry {
  const grip = headerCell.querySelector<HTMLElement>(
    'button[aria-label^="Reorder"]'
  );
  if (!grip) {
    throw new Error("header cell has no reorder grip");
  }
  const glyphEl = grip.querySelector<SVGElement>("svg");
  if (!glyphEl) {
    throw new Error("reorder grip has no glyph");
  }
  const boxLeft = resolveSpacingToken(grip, RE_LEFT_OFFSET);
  const boxWidth = resolveSpacingToken(grip, RE_SIZE);
  const glyphWidth = resolveSpacingToken(glyphEl, RE_SIZE);
  const labelStartX = resolveSpacingToken(headerCell, RE_PADDING_LEFT);
  if (
    boxLeft == null ||
    boxWidth == null ||
    glyphWidth == null ||
    labelStartX == null
  ) {
    throw new Error("grip is not positioned by the resolvable token set");
  }
  const boxRight = boxLeft + boxWidth;
  const glyphLeft = resolveGlyphLeft(grip, boxLeft, boxWidth, glyphWidth);
  return {
    box: [boxLeft, boxRight],
    glyph: [glyphLeft, glyphLeft + glyphWidth],
    ink: resolveInk(glyphEl, glyphLeft, glyphWidth),
    labelStartX,
  };
}

function resolveInk(
  glyphEl: SVGElement,
  glyphLeft: number,
  glyphWidth: number
): [number, number] {
  const viewBox = glyphEl
    .getAttribute("viewBox")
    ?.split(RE_VIEW_BOX_SEPARATOR)
    .map(Number);
  const circles = [...glyphEl.querySelectorAll("circle")];
  if (viewBox?.length !== 4 || circles.length === 0) {
    throw new Error("grip glyph exposes no resolvable ink geometry");
  }
  const edges = circles.flatMap((circle) => {
    const cx = Number(circle.getAttribute("cx"));
    const r = Number(circle.getAttribute("r"));
    return [cx - r, cx + r];
  });
  const scale = glyphWidth / viewBox[2];
  return [
    glyphLeft + (Math.min(...edges) - viewBox[0]) * scale,
    glyphLeft + (Math.max(...edges) - viewBox[0]) * scale,
  ];
}

function resolveGlyphLeft(
  grip: HTMLElement,
  boxLeft: number,
  boxWidth: number,
  glyphWidth: number
): number {
  const free = boxWidth - glyphWidth;
  if (grip.classList.contains("justify-end")) {
    return boxLeft + free;
  }
  if (grip.classList.contains("justify-center")) {
    return boxLeft + free / 2;
  }
  return boxLeft;
}

function resolveNeighbourResizeReach(container: HTMLElement): {
  hitWidth: number;
  reach: number;
} {
  const strip = container.querySelector<HTMLElement>(
    'button[aria-label^="Resize"]'
  );
  if (!strip) {
    throw new Error("no resize strip rendered to measure");
  }
  const rightOffset = resolveSpacingToken(strip, RE_RIGHT_OFFSET);
  const width = resolveSpacingToken(strip, RE_WIDTH);
  if (rightOffset == null || width == null) {
    throw new Error("resize strip is not positioned by the resolvable tokens");
  }
  const overshootFromOwnPaddingBox = Math.max(0, -rightOffset);
  const ownCell = strip.closest<HTMLElement>("[data-column-id]");
  const dividerWidth =
    ownCell?.classList.contains(BORDER_LEFT_CLASS) === true
      ? BORDER_LEFT_WIDTH_PX
      : 0;
  return {
    hitWidth: width,
    reach: Math.max(0, overshootFromOwnPaddingBox - dividerWidth),
  };
}

function reorderableHeaderCell(
  container: HTMLElement,
  columnId: string
): HTMLElement {
  const cells = container.querySelectorAll<HTMLElement>(
    `[data-column-id="${columnId}"]`
  );
  const header = [...cells].find((cell) =>
    cell.querySelector('button[aria-label^="Reorder"]')
  );
  if (!header) {
    throw new Error(`no reorderable header cell for column "${columnId}"`);
  }
  return header;
}

describe("GridTable reorder grip — position within its own column (ISS-5356)", () => {
  it("keeps the glyph clear of the label's first character (FEA-4158)", () => {
    const { container } = renderGrid([]);
    for (const column of COLUMNS) {
      const { glyph, ink, labelStartX } = resolveGripGeometry(
        reorderableHeaderCell(container, column.id)
      );
      expect(glyph[1]).toBeLessThanOrEqual(labelStartX);
      expect(ink[1]).toBeLessThan(labelStartX);
    }
  });

  it("takes no pointer events, so it can neither steal the sort click nor fight the neighbour's resize strip", () => {
    const { container } = renderResizableGrid();
    for (const column of COLUMNS) {
      const grip = reorderableHeaderCell(container, column.id).querySelector(
        'button[aria-label^="Reorder"]'
      );
      expect(grip?.classList.contains("pointer-events-none")).toBe(true);
    }
  });

  it("paints the dots wholly inside its OWN column, not astride the divider", () => {
    const { container } = renderGrid([]);
    for (const column of COLUMNS) {
      const { ink, labelStartX } = resolveGripGeometry(
        reorderableHeaderCell(container, column.id)
      );
      expect(ink[0]).toBeGreaterThan(0);
      expect(ink[1]).toBeLessThan(labelStartX);
    }
  });

  it("sits optically balanced in the gutter, not pinned to either edge", () => {
    const { container } = renderGrid([]);
    for (const column of COLUMNS) {
      const { ink, labelStartX } = resolveGripGeometry(
        reorderableHeaderCell(container, column.id)
      );
      const inkCentre = (ink[0] + ink[1]) / 2;
      expect(Math.abs(inkCentre - labelStartX / 2)).toBeLessThanOrEqual(
        MAX_GUTTER_CENTRE_DRIFT_PX
      );
    }
  });

  it("makes the HEADER CELL the pointer drag target, so reorder keeps a hit area without a lane", () => {
    const { container } = renderGrid([]);
    for (const column of COLUMNS) {
      const header = reorderableHeaderCell(container, column.id);
      expect(header.getAttribute("draggable")).toBe("true");
      const height = resolveSpacingToken(header, RE_HEIGHT);
      expect(height).not.toBeNull();
      expect(height as number).toBeGreaterThanOrEqual(MIN_HIT_BOX_PX);
      expect(MIN_COLUMN_WIDTH_PX).toBeGreaterThanOrEqual(MIN_HIT_BOX_PX);
    }
  });

  it("paints the dots clear of the neighbour's resize reach, so grabbing the cue never resizes", () => {
    const { container } = renderResizableGrid();
    const { hitWidth, reach } = resolveNeighbourResizeReach(container);
    expect(hitWidth).toBeGreaterThanOrEqual(MIN_RESIZE_HIT_WIDTH_PX);
    for (const column of COLUMNS) {
      const header = reorderableHeaderCell(container, column.id);
      const { box, ink } = resolveGripGeometry(header);
      expect(ink[0]).toBeGreaterThanOrEqual(reach);
      const grip = header.querySelector('button[aria-label^="Reorder"]');
      expect(grip?.classList.contains("pointer-events-none")).toBe(true);
      expect(box[0]).toBeLessThan(ink[0]);
    }
  });

  it("positions every column's grip identically, whatever its headerAlign", () => {
    const { container } = renderGrid([], [COLUMNS[1].id]);
    const plain = resolveGripGeometry(
      reorderableHeaderCell(container, COLUMNS[0].id)
    );
    const endAligned = resolveGripGeometry(
      reorderableHeaderCell(container, COLUMNS[1].id)
    );
    expect(endAligned.box).toStrictEqual(plain.box);
    expect(endAligned.glyph).toStrictEqual(plain.glyph);
  });
});

function renderResizableGrid() {
  return render(
    <GridTable<Row>
      columnOrder={[]}
      columns={COLUMNS}
      columnWidths={{ owner: 120, status: 120 }}
      enhancedHeaderInteractions
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      onColumnOrderChange={() => {}}
      onColumnWidthChange={() => {}}
      renderCell={(columnId, row) => (
        <span>
          {columnId}:{row.name}
        </span>
      )}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

function renderStaticGrid() {
  return render(
    <GridTable<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns={GRID_TEMPLATE}
      items={ROWS}
      leadingLabel="Name"
      renderCell={(columnId, row) => (
        <span>
          {columnId}:{row.name}
        </span>
      )}
      renderLead={(row) => <span>{row.name}</span>}
    />
  );
}

const COLUMN_DRAG_DATA_TYPE = "text/x-grid-table-column";

function createDataTransferStub() {
  const store = new Map<string, string>();
  return {
    effectAllowed: "",
    getData: (type: string) => store.get(type) ?? "",
    setData: vi.fn((type: string, value: string) => {
      store.set(type, value);
    }),
    get types() {
      return [...store.keys()];
    },
  };
}

describe("GridTable reorder — the header cell drives the pointer drag (ISS-5812)", () => {
  it("writes the dragged column id on dragstart and reorders on drop", () => {
    const onColumnOrderChange = vi.fn();
    render(
      <GridTable<Row>
        columnOrder={["owner", "status"]}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        items={ROWS}
        leadingLabel="Name"
        onColumnOrderChange={onColumnOrderChange}
        renderCell={(columnId, row) => (
          <span>
            {columnId}:{row.name}
          </span>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const source = screen.getByRole("columnheader", { name: "Owner" });
    const target = screen.getByRole("columnheader", { name: "Status" });
    const dataTransfer = createDataTransferStub();

    fireEvent.dragStart(source, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalledWith(
      COLUMN_DRAG_DATA_TYPE,
      "owner"
    );
    expect(dataTransfer.effectAllowed).toBe("move");

    fireEvent.drop(target, { dataTransfer });
    expect(onColumnOrderChange).toHaveBeenCalledWith(["status", "owner"]);
  });

  it("does not reorder when a column is dropped on itself", () => {
    const onColumnOrderChange = vi.fn();
    render(
      <GridTable<Row>
        columnOrder={["owner", "status"]}
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns={GRID_TEMPLATE}
        items={ROWS}
        leadingLabel="Name"
        onColumnOrderChange={onColumnOrderChange}
        renderCell={(columnId, row) => (
          <span>
            {columnId}:{row.name}
          </span>
        )}
        renderLead={(row) => <span>{row.name}</span>}
      />
    );
    const source = screen.getByRole("columnheader", { name: "Owner" });
    const dataTransfer = createDataTransferStub();
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.drop(source, { dataTransfer });
    expect(onColumnOrderChange).not.toHaveBeenCalled();
  });

  it("does not enter the dragging state when the dragstart carries no payload", () => {
    const { container } = renderGrid([]);
    const header = reorderableHeaderCell(container, COLUMNS[0].id);
    fireEvent.dragStart(header);
    expect(header.className).not.toContain("opacity-45");
  });

  it("leaves a non-reorderable column's header undraggable, so it cannot be dragged at all", () => {
    const { container } = renderStaticGrid();
    const cells = container.querySelectorAll<HTMLElement>("[data-column-id]");
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      expect(cell.getAttribute("draggable")).not.toBe("true");
    }
  });

  it("keeps the focus ring inside the grip's own box", () => {
    const { container } = renderGrid([]);
    for (const column of COLUMNS) {
      const grip = reorderableHeaderCell(container, column.id).querySelector(
        'button[aria-label^="Reorder"]'
      );
      expect(grip?.classList.contains("focus-visible:ring-2")).toBe(true);
      expect(grip?.classList.contains("focus-visible:ring-inset")).toBe(true);
    }
  });

  it("keeps the resize strip from starting a column drag", () => {
    const { container } = renderResizableGrid();
    const strip = container.querySelector<HTMLElement>(
      'button[aria-label^="Resize"]'
    );
    if (!strip) {
      throw new Error("no resize strip rendered");
    }
    const pointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(pointerDown, "button", { value: 0 });
    Object.defineProperty(pointerDown, "pointerId", { value: 1 });
    strip.setPointerCapture = () => {};
    strip.dispatchEvent(pointerDown);
    expect(pointerDown.defaultPrevented).toBe(true);
  });
});
