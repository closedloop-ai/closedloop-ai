import { GRID_ROW_SPACER_LEADING } from "@closedloop-ai/design-system/components/ui/grid-table-v2-windowed-rows";
import {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@closedloop-ai/design-system/components/ui/table-page-size-select";
import {
  GRID_TABLE_ROW_HEIGHT_PX,
  resolveGridRowWindow,
} from "@closedloop-ai/design-system/lib/grid-row-window";
import { GRID_ROW_SELECTOR } from "@closedloop-ai/design-system/lib/grid-table-navigation";
import { queryGridDataRows } from "@closedloop-ai/design-system/lib/grid-table-v2-row-drag";
import { createSessionTableRowFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { restoreContentScrollPosition } from "../../../navigation/use-content-scroll-restoration";

const PAGE_SIZE = TABLE_PAGE_SIZE_OPTIONS.at(-1) ?? DEFAULT_TABLE_PAGE_SIZE;
const ROWS = Array.from({ length: PAGE_SIZE * 5 }, (_, index) =>
  createSessionTableRowFixture({
    id: sessionRowId(index),
    name: `agent/desktop-${index}`,
  })
);
const VIEWPORT_HEIGHT_PX = 440;
const CONTENT_ABOVE_GRID_PX = 300;
const RESTORED_ROW_INDEX = 60;
const RESTORED_SCROLL_TOP_PX =
  CONTENT_ABOVE_GRID_PX + RESTORED_ROW_INDEX * GRID_TABLE_ROW_HEIGHT_PX;
const GRID_WIDTH_PX = 1440;

const ROWS_ANCHOR_SELECTOR = `[data-grid-row-spacer="${GRID_ROW_SPACER_LEADING}"]`;

let restoreContainerWidth: (() => void) | null = null;
let restoreResizeObserver: (() => void) | undefined;
let restoreMatchMedia: (() => void) | undefined;
let restoreRects: (() => void) | null = null;
let disposeRestore: (() => void) | null = null;

beforeEach(() => {
  restoreResizeObserver = installResizeObserver();
  restoreMatchMedia = installMatchMedia();
});

afterEach(() => {
  disposeRestore?.();
  disposeRestore = null;
  cleanup();
  restoreRects?.();
  restoreRects = null;
  restoreContainerWidth?.();
  restoreContainerWidth = null;
  restoreResizeObserver?.();
  restoreMatchMedia?.();
  document.body.replaceChildren();
});

describe("Desktop Sessions windowed body (ISS-12288)", () => {
  it("paints a window of the page inside the supplied scroller", () => {
    const { grid } = renderDesktopSessions({ scrolls: true });

    const ariaRowCount = Number(grid.getAttribute("aria-rowcount"));
    expect(ariaRowCount).toBeGreaterThanOrEqual(PAGE_SIZE + 1);
    expect(queryGridDataRows(grid).length).toBeLessThan(PAGE_SIZE);
    expect(queryGridDataRows(grid).length).toBeGreaterThan(0);
  });

  it("paints every row when no ancestor scrolls", () => {
    const { grid } = renderDesktopSessions({ scrolls: false });

    expect(queryGridDataRows(grid).length).toBe(PAGE_SIZE);
  });

  it("moves the window to the rows a restored offset lands on", async () => {
    const { grid, scroller } = renderDesktopSessions({ scrolls: true });
    const before = paintedRowIds(grid);

    await act(async () => {
      disposeRestore = restoreContentScrollPosition(
        scroller,
        RESTORED_SCROLL_TOP_PX
      );
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise((resolve) => {
        globalThis.requestAnimationFrame(() => resolve(undefined));
      });
    });

    const after = paintedRowIds(grid);
    expect(scroller.scrollTop).toBe(RESTORED_SCROLL_TOP_PX);
    expect(after).not.toEqual(before);
    expect(after).not.toContain(sessionRowId(0));
    expect(after).toEqual(restoredWindowRowIds());
  });
});

function sessionRowId(index: number): string {
  return `ses-${index}`;
}

function paintedRowIds(grid: HTMLElement): string[] {
  return queryGridDataRows(grid).map(
    (row) => row.dataset.gridRowId ?? "<unidentified>"
  );
}

function restoredWindowRowIds(): string[] {
  const { startIndex, endIndex } = resolveGridRowWindow({
    rowCount: PAGE_SIZE,
    rowHeightPx: GRID_TABLE_ROW_HEIGHT_PX,
    rowsOffsetPx: CONTENT_ABOVE_GRID_PX,
    scrollTop: RESTORED_SCROLL_TOP_PX,
    viewportHeightPx: VIEWPORT_HEIGHT_PX,
  });
  return Array.from({ length: endIndex - startIndex }, (_, offset) =>
    sessionRowId(startIndex + offset)
  );
}

function renderDesktopSessions({ scrolls }: { scrolls: boolean }): {
  grid: HTMLElement;
  scroller: HTMLElement;
} {
  restoreContainerWidth = stubContainerWidthPx(GRID_WIDTH_PX);
  const scroller = document.createElement("div");
  scroller.style.overflowY = scrolls ? "auto" : "visible";
  Object.defineProperty(scroller, "clientHeight", {
    configurable: true,
    value: VIEWPORT_HEIGHT_PX,
  });
  let offset = 0;
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => offset,
    set: (next: number) => {
      offset = next;
    },
  });
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    value: CONTENT_ABOVE_GRID_PX + PAGE_SIZE * GRID_TABLE_ROW_HEIGHT_PX,
  });
  const above = document.createElement("div");
  above.style.height = `${CONTENT_ABOVE_GRID_PX}px`;
  const container = document.createElement("div");
  scroller.append(above, container);
  document.body.append(scroller);
  restoreRects = installMeasuredRects(scroller);

  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <SessionsListSurfaceV2
        hasConnectedAgent
        initialDateRange="all"
        mode="expanded"
        pageSize={PAGE_SIZE}
        rows={ROWS}
        usage={undefined}
      />
    </FeatureFlagAdapterProvider>,
    { container }
  );
  const grid = container.querySelector<HTMLElement>('[role="grid"]');
  if (grid === null) {
    throw new Error("desktop Sessions rendered no grid");
  }
  return { grid, scroller };
}

function installMeasuredRects(scroller: HTMLElement): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function measuredRect(
    this: Element
  ): DOMRect {
    if (this === scroller) {
      return rectAt({ heightPx: VIEWPORT_HEIGHT_PX, topPx: 0 });
    }
    if (this.matches(ROWS_ANCHOR_SELECTOR)) {
      return rectAt({
        heightPx: 0,
        topPx: CONTENT_ABOVE_GRID_PX - scroller.scrollTop,
      });
    }
    if (this.matches(GRID_ROW_SELECTOR)) {
      return rectAt({ heightPx: GRID_TABLE_ROW_HEIGHT_PX, topPx: 0 });
    }
    return original.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

function rectAt({
  heightPx,
  topPx,
}: {
  heightPx: number;
  topPx: number;
}): DOMRect {
  return {
    bottom: topPx + heightPx,
    height: heightPx,
    left: 0,
    right: 0,
    toJSON: () => ({}),
    top: topPx,
    width: 0,
    x: 0,
    y: topPx,
  } as DOMRect;
}

function installResizeObserver(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
      return;
    }
    Object.defineProperty(globalThis, "ResizeObserver", originalDescriptor);
  };
}

function installMatchMedia(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "matchMedia"
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(window, "matchMedia");
      return;
    }
    Object.defineProperty(window, "matchMedia", originalDescriptor);
  };
}
