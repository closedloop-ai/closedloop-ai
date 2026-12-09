import { GridTableV2 } from "@closedloop-ai/design-system/components/ui/grid-table-v2";
import {
  GRID_ROW_SPACER_GAP,
  GRID_ROW_SPACER_LEADING,
  GRID_ROW_SPACER_TRAILING,
} from "@closedloop-ai/design-system/components/ui/grid-table-v2-windowed-rows";
import { TableInlineCreateRow } from "@closedloop-ai/design-system/components/ui/table-inline-create-row";
import { GRID_TABLE_ROW_HEIGHT_PX } from "@closedloop-ai/design-system/lib/grid-row-window";
import { AFTER_ROWS_ROW_ID } from "@closedloop-ai/design-system/lib/grid-table-v2-after-row";
import { HEADER_ROW_ID } from "@closedloop-ai/design-system/lib/grid-table-v2-chrome-rows";
import type { GridTableV2Group } from "@closedloop-ai/design-system/lib/grid-table-v2-types";
import { rovingTabStop } from "@closedloop-ai/design-system/test/grid-roving-tab-stop";
import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Row = { id: string; name: string };

const ROW_COUNT = 500;
const VIEWPORT_HEIGHT_PX = 440;
const ROWS: Row[] = Array.from({ length: ROW_COUNT }, (_, index) => ({
  id: `row-${index}`,
  name: `Row ${index}`,
}));
const COLUMNS = [{ id: "status", label: "Status" }];
const CREATE_ROW_LABEL = "Add session";
const ONE_BAND: GridTableV2Group<Row>[] = [
  { items: ROWS, key: "band", label: "Band" },
];

let restoreRect: (() => void) | null = null;

afterEach(() => {
  restoreRect?.();
  restoreRect = null;
  document.body.replaceChildren();
});

function mountScroller({
  scrolls = true,
  viewportHeightPx = VIEWPORT_HEIGHT_PX,
}: {
  scrolls?: boolean;
  viewportHeightPx?: number | null;
} = {}): HTMLDivElement {
  const scroller = document.createElement("div");
  scroller.style.overflowY = scrolls ? "auto" : "visible";
  if (viewportHeightPx !== null) {
    Object.defineProperty(scroller, "clientHeight", {
      configurable: true,
      value: viewportHeightPx,
    });
  }
  let offset = 0;
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => offset,
    set: (next: number) => {
      offset = next;
    },
  });
  document.body.append(scroller);
  return scroller;
}

function renderGrid({
  groups,
  navigableHeaderCells,
  onSelectAllRows,
  scroller,
  withCreateRow = false,
}: {
  groups?: GridTableV2Group<Row>[];
  navigableHeaderCells?: boolean;
  onSelectAllRows?: (items: readonly Row[]) => void;
  scroller: HTMLDivElement;
  withCreateRow?: boolean;
}) {
  return render(
    <GridTableV2<Row>
      columns={COLUMNS}
      getRowId={(row) => row.id}
      gridTemplateColumns="200px 120px"
      groups={groups}
      items={groups ? [] : ROWS}
      leadingLabel="Name"
      navigableHeaderCells={navigableHeaderCells}
      onSelectAllRows={onSelectAllRows}
      renderAfterRows={
        withCreateRow ? (
          <TableInlineCreateRow
            active={false}
            gridTemplateColumns="200px 120px"
            label={CREATE_ROW_LABEL}
            onActivate={noop}
            onCancel={noop}
            onCommit={noop}
          />
        ) : undefined
      }
      renderCell={(_columnId, row) => <span>{`Status ${row.name}`}</span>}
      renderLead={(row) => <span>{row.name}</span>}
      virtualizeRows
    />,
    { container: scroller }
  );
}

function noop() {}

function paintedRowIds(scroller: HTMLElement): string[] {
  return Array.from(
    scroller.querySelectorAll<HTMLElement>("[data-grid-row]")
  ).map((row) => row.dataset.gridRowId ?? "");
}

function spacerHeightPx(scroller: HTMLElement, spacer: string): number {
  const element = scroller.querySelector<HTMLElement>(
    `[data-grid-row-spacer="${spacer}"]`
  );
  return element ? Number.parseFloat(element.style.height || "0") : 0;
}

async function scrollTo(
  scroller: HTMLElement,
  offsetPx: number
): Promise<void> {
  await act(async () => {
    scroller.scrollTop = offsetPx;
    fireEvent.scroll(scroller);
    await nextFrame();
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.requestAnimationFrame(() => resolve());
  });
}

function firstCellOf(rowId: string): HTMLElement {
  const cell = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"] [data-grid-cell]`
  );
  if (!cell) {
    throw new Error(`row ${rowId} is not painted`);
  }
  return cell;
}

describe("GridTableV2 virtualizeRows", () => {
  it("never builds the whole population at mount", () => {
    let leadRenders = 0;
    const scroller = mountScroller();
    render(
      <GridTableV2<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS}
        leadingLabel="Name"
        renderCell={() => null}
        renderLead={(row) => {
          leadRenders += 1;
          return <span>{row.name}</span>;
        }}
        virtualizeRows
      />,
      { container: scroller }
    );

    expect(leadRenders).toBeLessThan(ROW_COUNT);
    expect(paintedRowIds(scroller).length).toBeLessThan(ROW_COUNT);
  });

  it("commits a bounded slice of a 500-row page", () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    const painted = paintedRowIds(scroller);
    expect(painted.length).toBeGreaterThan(0);
    expect(painted.length).toBeLessThan(ROW_COUNT);
    expect(painted).toContain("row-0");
  });

  it("holds the unpainted rows' height, so the scroll range is unchanged", () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    const accounted =
      spacerHeightPx(scroller, GRID_ROW_SPACER_LEADING) +
      paintedRowIds(scroller).length * GRID_TABLE_ROW_HEIGHT_PX +
      spacerHeightPx(scroller, GRID_ROW_SPACER_TRAILING);
    expect(accounted).toBe(ROW_COUNT * GRID_TABLE_ROW_HEIGHT_PX);
  });

  it("paints the rows the scroll offset reaches", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    await scrollTo(scroller, 100 * GRID_TABLE_ROW_HEIGHT_PX);

    const painted = paintedRowIds(scroller);
    expect(painted).toContain("row-100");
    expect(painted).not.toContain("row-0");
    expect(spacerHeightPx(scroller, GRID_ROW_SPACER_LEADING)).toBeGreaterThan(
      0
    );
  });

  it("keeps a tab stop inside the painted slice once the window has moved", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    await scrollTo(scroller, 100 * GRID_TABLE_ROW_HEIGHT_PX);

    const tabStop = rovingTabStop();
    expect(tabStop).not.toBeNull();
    expect(scroller.contains(tabStop)).toBe(true);
  });

  it("counts in the row height it MEASURES, not the default-font constant", () => {
    const measuredRowHeightPx = 60;
    const original = Element.prototype.getBoundingClientRect;
    restoreRect = () => {
      Element.prototype.getBoundingClientRect = original;
    };
    Element.prototype.getBoundingClientRect = function boundedRect(
      this: Element
    ) {
      const height = this.matches("[data-grid-row]") ? measuredRowHeightPx : 0;
      return rectOfHeight(height);
    };

    const scroller = mountScroller();
    renderGrid({ scroller });

    const painted = paintedRowIds(scroller).length;
    expect(painted).toBeLessThan(ROW_COUNT);
    expect(spacerHeightPx(scroller, GRID_ROW_SPACER_TRAILING)).toBe(
      (ROW_COUNT - painted) * measuredRowHeightPx
    );
  });

  it("puts the leading spacer first in the row container, directly after the sticky header row", () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    const spacer = scroller.querySelector(
      `[data-grid-row-spacer="${GRID_ROW_SPACER_LEADING}"]`
    );
    expect(spacer).not.toBeNull();
    expect(spacer?.previousElementSibling).toBeNull();
    const rowContainer = spacer?.parentElement;
    expect(rowContainer?.parentElement).toHaveAttribute("data-grid-body");
    expect(rowContainer?.previousElementSibling).toHaveAttribute("role", "row");
    expect(rowContainer?.previousElementSibling).toHaveClass("sticky");
  });

  it("lands a row revealed upward below the sticky header across the row container (ISS-13467)", async () => {
    const stickyHeaderHeightPx = 35;
    const isStickyHeader = (element: Element) =>
      element.matches('[role="row"].sticky');
    const originalStyle = globalThis.getComputedStyle;
    const stickyStyle = document.createElement("div").style;
    stickyStyle.position = "sticky";
    const styleSpy = vi
      .spyOn(globalThis, "getComputedStyle")
      .mockImplementation((element, pseudo) =>
        isStickyHeader(element) ? stickyStyle : originalStyle(element, pseudo)
      );
    const originalRect = Element.prototype.getBoundingClientRect;
    restoreRect = () => {
      Element.prototype.getBoundingClientRect = originalRect;
      styleSpy.mockRestore();
    };
    Element.prototype.getBoundingClientRect = function headerRect(
      this: Element
    ) {
      const height = isStickyHeader(this) ? stickyHeaderHeightPx : 0;
      return rectOfHeight(height);
    };
    const scroller = mountScroller();
    renderGrid({ scroller });
    await scrollTo(scroller, 40 * GRID_TABLE_ROW_HEIGHT_PX);

    fireEvent.keyDown(firstCellOf("row-40"), { key: "ArrowUp" });

    expect(scroller.scrollTop).toBe(
      39 * GRID_TABLE_ROW_HEIGHT_PX - stickyHeaderHeightPx
    );
  });

  it("reports the whole population to select-all, not the painted slice", () => {
    const onSelectAllRows = vi.fn();
    const scroller = mountScroller();
    renderGrid({ onSelectAllRows, scroller });

    fireEvent.keyDown(firstCellOf("row-0"), { ctrlKey: true, key: "a" });

    expect(onSelectAllRows).toHaveBeenCalledTimes(1);
    expect(onSelectAllRows.mock.calls[0]?.[0]).toHaveLength(ROW_COUNT);
  });

  it("reaches the population's last row on Ctrl+End, not the last painted one", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    fireEvent.keyDown(firstCellOf("row-0"), { ctrlKey: true, key: "End" });
    expect(scroller.scrollTop).toBe(
      ROW_COUNT * GRID_TABLE_ROW_HEIGHT_PX - VIEWPORT_HEIGHT_PX
    );
    await scrollTo(scroller, scroller.scrollTop);

    expect(paintedRowIds(scroller)).toContain(`row-${ROW_COUNT - 1}`);
    expect(document.activeElement?.closest("[data-grid-row]")).toHaveAttribute(
      "data-grid-row-id",
      `row-${ROW_COUNT - 1}`
    );
  });

  it("steps onto a row past the window and keeps the column", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });

    const painted = paintedRowIds(scroller);
    const lastPainted = painted.at(-1) ?? "";
    const cell = firstCellOf(lastPainted);
    const column = cell.getAttribute("aria-colindex");
    fireEvent.keyDown(cell, { key: "ArrowDown" });
    await scrollTo(scroller, scroller.scrollTop);

    const landedRow = document.activeElement?.closest("[data-grid-row]");
    expect(landedRow).not.toBe(cell.closest("[data-grid-row]"));
    expect(document.activeElement).toHaveAttribute("aria-colindex", column);
  });

  it.each([
    ["the body is grouped", { groups: ONE_BAND }],
    ["the scroller reports no height", { viewportHeightPx: null }],
    ["nothing above the grid scrolls", { scrolls: false }],
  ])("paints every row when %s", (_label, options) => {
    const scroller = mountScroller({
      scrolls: "scrolls" in options ? options.scrolls : true,
      viewportHeightPx:
        "viewportHeightPx" in options
          ? options.viewportHeightPx
          : VIEWPORT_HEIGHT_PX,
    });
    renderGrid({
      groups: "groups" in options ? options.groups : undefined,
      scroller,
    });

    expect(paintedRowIds(scroller)).toHaveLength(ROW_COUNT);
    expect(spacerHeightPx(scroller, GRID_ROW_SPACER_TRAILING)).toBe(0);
    expect(rovingTabStop()?.closest("[data-grid-row]")).not.toBeNull();
  });
});

describe("GridTableV2 virtualizeRows focus retention", () => {
  const FAR_SCROLL_ROW = 300;

  function focusFirstCellOf(rowId: string): HTMLElement {
    const cell = firstCellOf(rowId);
    act(() => {
      cell.focus();
      fireEvent.focus(cell);
    });
    return cell;
  }

  function paintedSliceExcludes(scroller: HTMLElement): boolean {
    return (
      scroller.querySelector(
        `[data-grid-row-spacer="${GRID_ROW_SPACER_GAP}"]`
      ) !== null
    );
  }

  it("keeps the focused row painted and focused across a scroll past it", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });
    const focused = focusFirstCellOf("row-2");

    await scrollTo(scroller, FAR_SCROLL_ROW * GRID_TABLE_ROW_HEIGHT_PX);

    expect(paintedRowIds(scroller)).toContain(`row-${FAR_SCROLL_ROW}`);
    expect(paintedSliceExcludes(scroller)).toBe(true);
    expect(paintedRowIds(scroller)).toContain("row-2");
    expect(document.activeElement).toBe(focused);
    expect(rovingTabStop()).toBe(focused);
  });

  it("still accounts for every unpainted row's height while retaining one", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });
    focusFirstCellOf("row-2");

    await scrollTo(scroller, FAR_SCROLL_ROW * GRID_TABLE_ROW_HEIGHT_PX);

    expect(paintedSliceExcludes(scroller)).toBe(true);
    const accounted =
      spacerHeightPx(scroller, GRID_ROW_SPACER_LEADING) +
      spacerHeightPx(scroller, GRID_ROW_SPACER_GAP) +
      paintedRowIds(scroller).length * GRID_TABLE_ROW_HEIGHT_PX +
      spacerHeightPx(scroller, GRID_ROW_SPACER_TRAILING);
    expect(accounted).toBe(ROW_COUNT * GRID_TABLE_ROW_HEIGHT_PX);
  });

  it("retains a row the window has scrolled ABOVE as well as below", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });
    await scrollTo(scroller, FAR_SCROLL_ROW * GRID_TABLE_ROW_HEIGHT_PX);
    const focused = focusFirstCellOf(`row-${FAR_SCROLL_ROW}`);

    await scrollTo(scroller, 0);

    expect(paintedRowIds(scroller)).toContain("row-0");
    expect(paintedSliceExcludes(scroller)).toBe(true);
    expect(paintedRowIds(scroller)).toContain(`row-${FAR_SCROLL_ROW}`);
    expect(document.activeElement).toBe(focused);
  });

  it("paints no gap once the window catches up with the retained row", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller });
    focusFirstCellOf("row-2");

    await scrollTo(scroller, 0);

    expect(paintedSliceExcludes(scroller)).toBe(false);
    expect(paintedRowIds(scroller)).toContain("row-2");
  });
});

describe("GridTableV2 virtualizeRows full navigation model", () => {
  function focusedRowId(): string | undefined {
    return document.activeElement?.closest<HTMLElement>("[data-grid-row]")
      ?.dataset.gridRowId;
  }

  it("reaches the column header on Ctrl+Home from a data row", () => {
    const scroller = mountScroller();
    renderGrid({ navigableHeaderCells: true, scroller });

    fireEvent.keyDown(firstCellOf("row-0"), { ctrlKey: true, key: "Home" });

    expect(focusedRowId()).toBe(HEADER_ROW_ID);
  });

  it("reaches the population's last row on Ctrl+End from the header", async () => {
    const scroller = mountScroller();
    renderGrid({ navigableHeaderCells: true, scroller });

    fireEvent.keyDown(firstCellOf(HEADER_ROW_ID), {
      ctrlKey: true,
      key: "End",
    });
    await scrollTo(scroller, scroller.scrollTop);

    expect(focusedRowId()).toBe(`row-${ROW_COUNT - 1}`);
  });

  it("reaches the trailing create row on Ctrl+End from a data row", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller, withCreateRow: true });

    fireEvent.keyDown(firstCellOf("row-0"), { ctrlKey: true, key: "End" });
    await scrollTo(scroller, scroller.scrollTop);

    expect(focusedRowId()).toBe(AFTER_ROWS_ROW_ID);
  });

  it("reaches row 0 on Ctrl+Home from the create row, not the first painted row", async () => {
    const scroller = mountScroller();
    renderGrid({ scroller, withCreateRow: true });
    await scrollTo(scroller, 460 * GRID_TABLE_ROW_HEIGHT_PX);
    expect(paintedRowIds(scroller)).not.toContain("row-0");

    fireEvent.keyDown(firstCellOf(AFTER_ROWS_ROW_ID), {
      ctrlKey: true,
      key: "Home",
    });
    await scrollTo(scroller, scroller.scrollTop);

    expect(focusedRowId()).toBe("row-0");
  });

  it("steps from the first data row up onto the header", () => {
    const scroller = mountScroller();
    renderGrid({ navigableHeaderCells: true, scroller });

    fireEvent.keyDown(firstCellOf("row-0"), { key: "ArrowUp" });

    expect(focusedRowId()).toBe(HEADER_ROW_ID);
  });

  it("leaves ArrowUp alone at the real top of the sequence", () => {
    const scroller = mountScroller();
    renderGrid({ navigableHeaderCells: true, scroller });
    const headerCell = firstCellOf(HEADER_ROW_ID);

    const claimed = fireEvent.keyDown(headerCell, { key: "ArrowUp" });

    expect(claimed).toBe(true);
    expect(document.activeElement).not.toBe(headerCell);
  });
});

describe("GridTableV2 virtualizeRows ARIA row lattice", () => {
  function rowIndexOf(rowId: string): string | null {
    return (
      document
        .querySelector<HTMLElement>(`[data-grid-row-id="${rowId}"]`)
        ?.getAttribute("aria-rowindex") ?? null
    );
  }

  it("counts the whole population plus the header and the create row", () => {
    const scroller = mountScroller();
    renderGrid({ scroller, withCreateRow: true });

    expect(
      scroller.querySelector("[data-grid-body]")?.getAttribute("aria-rowcount")
    ).toBe(String(ROW_COUNT + 2));
  });

  it("numbers the header 1 and each row by its position in the full list", async () => {
    const scroller = mountScroller();
    renderGrid({ navigableHeaderCells: true, scroller, withCreateRow: true });

    await scrollTo(scroller, 100 * GRID_TABLE_ROW_HEIGHT_PX);

    expect(rowIndexOf(HEADER_ROW_ID)).toBe("1");
    expect(rowIndexOf("row-100")).toBe("102");
    expect(rowIndexOf(AFTER_ROWS_ROW_ID)).toBe(String(ROW_COUNT + 2));
  });

  it("declares no lattice on a body that paints every row", () => {
    const scroller = mountScroller();
    render(
      <GridTableV2<Row>
        columns={COLUMNS}
        getRowId={(row) => row.id}
        gridTemplateColumns="200px 120px"
        items={ROWS}
        leadingLabel="Name"
        renderCell={() => null}
        renderLead={(row) => <span>{row.name}</span>}
      />,
      { container: scroller }
    );

    expect(
      scroller.querySelector("[data-grid-body]")?.getAttribute("aria-rowcount")
    ).toBeNull();
    expect(rowIndexOf("row-0")).toBeNull();
  });
});

function rectOfHeight(height: number): DOMRect {
  return DOMRect.fromRect({ height, width: 0, x: 0, y: 0 });
}
