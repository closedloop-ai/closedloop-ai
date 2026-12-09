import { SESSIONS_COST_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { EMPTY_SESSIONS_REMEMBERED_STORE } from "./fixtures/sessions-remembered-store";
import {
  actAndFlush,
  applyDefaultSessionsViewHooks,
  installDesktopApiStub,
  listWith,
  renderSessionsView,
  restoreDesktopApi,
  sessionsViewHookMocks,
} from "./fixtures/sessions-view-render-fixture";

const LOCAL_SOURCE_READY = {
  localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
};

const RE_V2_RESIZE_HANDLE = /^Resize .+ column, \d+ pixels wide/;
const RE_STATED_WIDTH = /(\d+) pixels wide/;
const COLUMN_OPTIONS_SELECTOR = "button[aria-label$='column options']";
const MOVE_SUBMENU_ITEM_NAME = "Move column";
const MOVE_TO_END_ITEM_NAME = "Move to end";

const SEEDED_ROWS = [{ id: "iss-9935-a" }, { id: "iss-9935-b" }];

function seedViewState(setColumnOrder: () => void): void {
  sessionsViewHookMocks().useSessionsViewState.mockReturnValue({
    rememberedStore: EMPTY_SESSIONS_REMEMBERED_STORE,
    columnOrder: undefined,
    groupBy: "none",
    hiddenSummaryCards: new Set<string>(),
    isViewReady: true,
    resetView: vi.fn(),
    secondarySorts: [],
    setColumnOrder,
    setGroupBy: vi.fn(),
    setSecondarySorts: vi.fn(),
    setSort: vi.fn(),
    sortDir: "desc",
    sortKey: null,
    toggleColumn: vi.fn(),
    toggleSummaryCard: vi.fn(),
    visibleColumns: new Set<string>(["name", "status", "repo"]),
  });
}

function seedSettledRows(): void {
  sessionsViewHookMocks().useAgentSessionsPageData.mockReturnValue({
    data: { list: { ...listWith(SEEDED_ROWS), total: SEEDED_ROWS.length } },
    isError: false,
    isFetching: false,
    isLoading: false,
    isPlaceholderData: false,
    refetch: vi.fn(),
  });
}

function installPointerCaptureStub(element: Element): void {
  const target = element as Element & {
    hasPointerCapture?: (pointerId: number) => boolean;
    releasePointerCapture?: (pointerId: number) => void;
    setPointerCapture?: (pointerId: number) => void;
  };
  target.hasPointerCapture ??= () => false;
  target.releasePointerCapture ??= () => undefined;
  target.setPointerCapture ??= () => undefined;
}

function createDataTransfer() {
  const values = new Map<string, string>();
  return {
    dropEffect: "",
    effectAllowed: "",
    types: [] as string[],
    getData(type: string) {
      return values.get(type) ?? "";
    },
    setData(type: string, value: string) {
      values.set(type, value);
      this.types.push(type);
    },
  };
}

const LEADING_COLUMN_ID = "__leading__";

const RESIZE_HANDLE_SELECTOR = "button[aria-label^='Resize ']";

function dataColumnHeaders(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="columnheader"][data-column-id]'
    ),
  ].filter((header) => header.dataset.columnId !== LEADING_COLUMN_ID);
}

function firstDataResizeHandle(): { handle: HTMLElement; widthPx: number } {
  const header = dataColumnHeaders().find(
    (candidate) => candidate.querySelector(RESIZE_HANDLE_SELECTOR) !== null
  );
  const handle = header?.querySelector<HTMLElement>(RESIZE_HANDLE_SELECTOR);
  if (!handle) {
    throw new Error("no data column rendered a v2 resize handle");
  }
  const label = handle.getAttribute("aria-label") ?? "";
  const stated = RE_STATED_WIDTH.exec(label);
  if (!(RE_V2_RESIZE_HANDLE.test(label) && stated)) {
    throw new Error(`resize handle states no v2 width: ${label}`);
  }
  return { handle, widthPx: Number(stated[1]) };
}

async function openColumnOptions(header: HTMLElement): Promise<void> {
  const trigger = header.querySelector<HTMLElement>(COLUMN_OPTIONS_SELECTOR);
  if (!trigger) {
    throw new Error(
      `no column options trigger on ${header.dataset.columnId ?? "?"}`
    );
  }
  await actAndFlush(() => {
    fireEvent.pointerDown(trigger, { button: 0, pointerId: 1 });
  });
}

async function renderDesktopSessionsV2(setColumnOrder = vi.fn()) {
  seedViewState(setColumnOrder);
  await renderSessionsView();
  return setColumnOrder;
}

beforeEach(() => {
  vi.clearAllMocks();
  applyDefaultSessionsViewHooks();
  seedSettledRows();
  installDesktopApiStub({
    getLocalSessionSourceStatus: vi.fn().mockResolvedValue(LOCAL_SOURCE_READY),
    onDbChanged: () => () => undefined,
  });
});

afterEach(() => {
  cleanup();
  restoreDesktopApi();
});

describe("desktop Sessions v2 — resize is operable through this shell", () => {
  it("grows the column on ArrowRight and restates the width in the handle's name", async () => {
    await renderDesktopSessionsV2();

    const before = firstDataResizeHandle();
    await actAndFlush(() => {
      fireEvent.keyDown(before.handle, { key: "ArrowRight" });
    });

    expect(firstDataResizeHandle().widthPx).toBeGreaterThan(before.widthPx);
  });

  it("shrinks it on ArrowLeft, so the keyboard reaches both directions here", async () => {
    await renderDesktopSessionsV2();

    const before = firstDataResizeHandle();
    await actAndFlush(() => {
      fireEvent.keyDown(before.handle, { key: "ArrowLeft" });
    });

    expect(firstDataResizeHandle().widthPx).toBeLessThan(before.widthPx);
  });

  it("tracks a pointer drag on the same handle, so pointer and keyboard agree", async () => {
    await renderDesktopSessionsV2();

    const before = firstDataResizeHandle();
    installPointerCaptureStub(before.handle);
    await actAndFlush(() => {
      fireEvent.pointerDown(before.handle, {
        button: 0,
        clientX: 100,
        pointerId: 1,
      });
      fireEvent.pointerMove(before.handle, { clientX: 160, pointerId: 1 });
      fireEvent.pointerUp(before.handle, { clientX: 160, pointerId: 1 });
    });

    expect(firstDataResizeHandle().widthPx).toBeGreaterThan(before.widthPx);
  });
});

describe("desktop Sessions v2 — reorder is operable through this shell", () => {
  it("drives setColumnOrder from a header drop", async () => {
    const setColumnOrder = await renderDesktopSessionsV2();

    const headers = [
      ...document.querySelectorAll<HTMLElement>(
        '[role="columnheader"][draggable="true"]'
      ),
    ];
    expect(headers.length).toBeGreaterThan(1);

    const draggedId = headers[1].dataset.columnId ?? "";
    const targetId = headers[0].dataset.columnId ?? "";

    const dataTransfer = createDataTransfer();
    await actAndFlush(() => {
      fireEvent.dragStart(headers[1], { dataTransfer });
      fireEvent.drop(headers[0], { dataTransfer });
    });

    expect(setColumnOrder).toHaveBeenCalledTimes(1);
    const nextOrder = setColumnOrder.mock.calls[0][0] as string[];
    expect(nextOrder.indexOf(draggedId)).toBeLessThan(
      nextOrder.indexOf(targetId)
    );
    expect(nextOrder).toContain(SESSIONS_COST_COLUMN_ID);
  });

  it("gives EVERY pointer-reorderable header the keyboard route too", async () => {
    await renderDesktopSessionsV2();

    const draggableHeaders = [
      ...document.querySelectorAll<HTMLElement>(
        '[role="columnheader"][draggable="true"]'
      ),
    ];
    expect(draggableHeaders.length).toBeGreaterThan(1);

    const withoutKeyboardRoute = draggableHeaders.filter(
      (header) => header.querySelector(COLUMN_OPTIONS_SELECTOR) === null
    );
    expect(
      withoutKeyboardRoute.map((header) => header.dataset.columnId)
    ).toEqual([]);
  });

  it("drives setColumnOrder from the menu's Move item, so the keyboard route is wired and not just present", async () => {
    const setColumnOrder = await renderDesktopSessionsV2();

    const visibleDataIds = dataColumnHeaders().map(
      (header) => header.dataset.columnId ?? ""
    );
    const moved = dataColumnHeaders().find(
      (header) => header.getAttribute("draggable") === "true"
    );
    if (!moved) {
      throw new Error("no draggable data column to move");
    }
    const movedId = moved.dataset.columnId ?? "";

    await openColumnOptions(moved);
    const moveSubTrigger = await screen.findByRole("menuitem", {
      name: MOVE_SUBMENU_ITEM_NAME,
    });
    await actAndFlush(() => {
      fireEvent.keyDown(moveSubTrigger, { key: "ArrowRight" });
    });
    const moveToEnd = await screen.findByRole("menuitem", {
      name: MOVE_TO_END_ITEM_NAME,
    });
    await actAndFlush(() => {
      fireEvent.click(moveToEnd);
    });

    expect(setColumnOrder).toHaveBeenCalledTimes(1);
    const nextOrder = setColumnOrder.mock.calls[0][0] as string[];
    const othersAfterMove = visibleDataIds
      .filter((id) => id !== movedId)
      .filter((id) => nextOrder.indexOf(id) > nextOrder.indexOf(movedId));
    expect(othersAfterMove).toEqual([]);
    expect(nextOrder).toContain(SESSIONS_COST_COLUMN_ID);
  });
});
