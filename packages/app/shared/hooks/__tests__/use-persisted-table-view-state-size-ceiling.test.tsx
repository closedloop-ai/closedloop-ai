import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_PRESERVED_COLUMN_IDS } from "../../lib/preserved-column-ids";
import {
  MAX_SERIALIZED_TABLE_VIEW_LENGTH,
  NO_OPAQUE_STORED_VIEW_FIELDS,
  serializeTableView,
  serializeTableViewWithinCeiling,
} from "../persisted-table-view-snapshot";
import {
  type RestoredTableView,
  usePersistedTableViewState,
} from "../use-persisted-table-view-state";
import {
  COLUMN_IDS,
  type ColumnId,
  type Extras,
  parse,
  render,
  type SortDir,
  type SortKey,
} from "./persisted-table-view-state.test-support";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const STORAGE_KEY = "test:view:web";
const HUGE_ID = "x".repeat(MAX_SERIALIZED_TABLE_VIEW_LENGTH);
const DECLARED_COLUMN_IDS: ReadonlySet<string> = new Set(COLUMN_IDS);

function seedSavedView(view: Record<string, unknown>) {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      hiddenColumns: [],
      sortDir: "asc",
      sortKey: "name",
      ...view,
    })
  );
}

function readSavedView(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
}

function dispatchStorage(newValue: string | null) {
  act(() => {
    globalThis.dispatchEvent(
      new StorageEvent("storage", { key: STORAGE_KEY, newValue })
    );
  });
}

const SMALL_VIEW = {
  columnOrder: ["a"],
  columnWidths: {},
  extras: { revealed: false, window: "7d" },
  hiddenColumns: ["b"],
  opaqueFields: NO_OPAQUE_STORED_VIEW_FIELDS,
  pageSize: 50,
  preservedColumnIds: NO_PRESERVED_COLUMN_IDS,
  sortDir: "asc",
  sortKey: "name",
} as const;

describe("serializeTableView — the ceiling", () => {
  it("returns the record at the ceiling and null one past it", () => {
    expect(MAX_SERIALIZED_TABLE_VIEW_LENGTH).toBe(65_536);
    const withBlob = (blob: string) => ({
      ...SMALL_VIEW,
      extras: { ...SMALL_VIEW.extras, blob },
    });
    const baseLength = serializeTableView(withBlob(""))?.length ?? 0;
    const padding = MAX_SERIALIZED_TABLE_VIEW_LENGTH - baseLength;

    const atCeiling = serializeTableView(withBlob("y".repeat(padding)));
    expect(atCeiling?.length).toBe(MAX_SERIALIZED_TABLE_VIEW_LENGTH);
    expect(serializeTableView(withBlob("y".repeat(padding + 1)))).toBeNull();
  });

  it("serializeTableViewWithinCeiling sheds the carried ids, then the width-only widths, then refuses", () => {
    const withHugeCarry = {
      ...SMALL_VIEW,
      preservedColumnIds: {
        columnOrder: [HUGE_ID],
        columnWidths: {},
        hiddenColumns: [],
      },
    };
    const shed = serializeTableViewWithinCeiling(
      withHugeCarry,
      DECLARED_COLUMN_IDS
    );
    expect(shed).toBe(serializeTableView(SMALL_VIEW));
    expect(shed).not.toContain(HUGE_ID);

    const withHugeWidthOnly = {
      ...withHugeCarry,
      columnWidths: { a: 120, [HUGE_ID]: 200 },
    };
    expect(
      serializeTableViewWithinCeiling(withHugeWidthOnly, DECLARED_COLUMN_IDS)
    ).toBe(serializeTableView({ ...SMALL_VIEW, columnWidths: { a: 120 } }));

    const withHugeExtras = {
      ...SMALL_VIEW,
      extras: { ...SMALL_VIEW.extras, blob: HUGE_ID },
    };
    expect(
      serializeTableViewWithinCeiling(withHugeExtras, DECLARED_COLUMN_IDS)
    ).toBeNull();
  });
});

describe("usePersistedTableViewState — writes past the ceiling", () => {
  it("sheds a pathologically LONG carried id on the first write and pins the loss", () => {
    seedSavedView({ columnOrder: ["c", HUGE_ID, "a"] });

    const { result } = render("web");

    const stored = readSavedView();
    expect(stored.columnOrder).toEqual(["c", "a"]);
    expect(localStorage.getItem(STORAGE_KEY)?.length).toBeLessThanOrEqual(
      MAX_SERIALIZED_TABLE_VIEW_LENGTH
    );
    expect(result.current.columnOrder).toEqual(["c", "a"]);
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain(HUGE_ID);
  });

  it("dedupes a shed write against the bytes actually written", () => {
    seedSavedView({ columnOrder: ["c", HUGE_ID, "a"] });
    const setItem = vi.spyOn(localStorage, "setItem");

    const { result } = render("web");
    const writesAfterMount = setItem.mock.calls.length;
    act(() => result.current.toggleSortDir());
    act(() => result.current.toggleSortDir());

    expect(setItem.mock.calls.length - writesAfterMount).toBe(2);
    expect(readSavedView().sortDir).toBe("asc");
  });
});

describe("usePersistedTableViewState — a corrupt applied order", () => {
  const REPEATED_KNOWN_ORDER = Array.from(
    { length: MAX_SERIALIZED_TABLE_VIEW_LENGTH },
    () => "a"
  );

  it("bounds the order on restore, so the write is not refused", () => {
    seedSavedView({ columnOrder: REPEATED_KNOWN_ORDER });
    const oversized = localStorage.getItem(STORAGE_KEY) ?? "";
    expect(oversized.length).toBeGreaterThan(MAX_SERIALIZED_TABLE_VIEW_LENGTH);

    const { result } = render("web");

    expect(result.current.columnOrder).toEqual(["a"]);
    const stored = localStorage.getItem(STORAGE_KEY) ?? "";
    expect(stored.length).toBeLessThanOrEqual(MAX_SERIALIZED_TABLE_VIEW_LENGTH);
    expect(readSavedView().columnOrder).toEqual(["a"]);
  });

  it("persists the reader's next edit instead of refusing it forever", () => {
    seedSavedView({ columnOrder: REPEATED_KNOWN_ORDER });
    const { result } = render("web");

    act(() => result.current.toggleSortDir());

    expect(readSavedView().sortDir).toBe("desc");
    expect(result.current.sortDir).toBe("desc");
  });

  it("bounds an order applied from a named saved view too", () => {
    const { result } = render("web");

    act(() =>
      result.current.applyView({
        columnOrder: [...REPEATED_KNOWN_ORDER, "b"],
        extras: { revealed: false, window: "7d" },
        hiddenColumns: [],
        sortDir: "asc",
        sortKey: "name",
      })
    );

    expect(result.current.columnOrder).toEqual(["a", "b"]);
    expect(localStorage.getItem(STORAGE_KEY)?.length).toBeLessThanOrEqual(
      MAX_SERIALIZED_TABLE_VIEW_LENGTH
    );
  });
});

type BlobExtras = { blob: string };

function parseWithBlob(
  raw: unknown
): RestoredTableView<"name" | "date", "asc" | "desc", BlobExtras> | null {
  if (raw === null || typeof raw !== "object") {
    return null;
  }
  const record = raw as Record<string, unknown>;
  return {
    columnOrder: Array.isArray(record.columnOrder)
      ? record.columnOrder.filter((id): id is string => typeof id === "string")
      : [],
    extras: { blob: typeof record.blob === "string" ? record.blob : "" },
    hiddenColumns: [],
    sortDir: record.sortDir === "desc" ? "desc" : "asc",
    sortKey: record.sortKey === "date" ? "date" : "name",
  };
}

function useBlobView() {
  return usePersistedTableViewState<
    "name" | "date",
    "asc" | "desc",
    "a" | "b" | "c",
    BlobExtras
  >({
    columnIds: COLUMN_IDS,
    defaultExtras: { blob: "" },
    defaultSortDir: "asc",
    defaultSortKey: "name",
    keyPrefix: "test:view:",
    parse: parseWithBlob,
    persistKey: "web",
    sortDirs: ["asc", "desc"],
  });
}

describe("usePersistedTableViewState — refusing an extras-only oversize", () => {
  it("refuses the write, leaves disk untouched, and does not throw", () => {
    const oversized = JSON.stringify({
      blob: HUGE_ID,
      sortDir: "asc",
      sortKey: "date",
    });
    localStorage.setItem(STORAGE_KEY, oversized);
    const setItem = vi.spyOn(localStorage, "setItem");

    const { result } = renderHook(() => useBlobView());
    expect(result.current.sortKey).toBe("date");
    act(() => result.current.toggleSortDir());

    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(oversized);
    expect(result.current.sortDir).toBe("desc");
  });

  it("still adopts a sibling tab's valid record after a refusal", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ blob: HUGE_ID, sortDir: "asc", sortKey: "date" })
    );
    const { result } = renderHook(() => useBlobView());
    act(() => result.current.toggleSortDir());

    const sibling = JSON.stringify({
      blob: "",
      sortDir: "asc",
      sortKey: "name",
    });
    localStorage.setItem(STORAGE_KEY, sibling);
    dispatchStorage(sibling);
    expect(result.current.sortKey).toBe("name");
    expect(result.current.extras.blob).toBe("");

    act(() => result.current.setSort("date"));
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}").sortKey).toBe(
      "date"
    );
  });

  it("an oversized-by-extras adoption does not echo, and the next edit is refused", () => {
    const { result } = renderHook(() => useBlobView());
    act(() => result.current.setSort("date"));
    const healthy = localStorage.getItem(STORAGE_KEY);
    const setItem = vi.spyOn(localStorage, "setItem");

    const oversized = JSON.stringify({
      blob: HUGE_ID,
      sortDir: "asc",
      sortKey: "name",
    });
    localStorage.setItem(STORAGE_KEY, oversized);
    dispatchStorage(oversized);
    expect(result.current.sortKey).toBe("name");
    expect(setItem).toHaveBeenCalledTimes(1);
    setItem.mockClear();

    act(() => result.current.toggleSortDir());
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(oversized);
    expect(healthy).not.toBe(oversized);
  });
});

describe("usePersistedTableViewState — an oversized-by-carry adoption", () => {
  it("is re-persisted shed, and the next edit writes", () => {
    const { result } = render("web");
    act(() => result.current.setSort("date"));
    const setItem = vi.spyOn(localStorage, "setItem");

    const oversized = JSON.stringify({
      columnOrder: ["c", HUGE_ID],
      hiddenColumns: [],
      sortDir: "asc",
      sortKey: "name",
    });
    localStorage.setItem(STORAGE_KEY, oversized);
    dispatchStorage(oversized);
    expect(result.current.sortKey).toBe("name");
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain(HUGE_ID);
    expect(readSavedView().columnOrder).toEqual(["c"]);
    setItem.mockClear();

    act(() => result.current.toggleColumn("b"));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(readSavedView().hiddenColumns).toEqual(["b"]);
  });

  it("re-persists shed even when the shed bytes match the last local write", () => {
    const { result } = render("web");
    act(() => result.current.setSort("date"));
    const healthy = localStorage.getItem(STORAGE_KEY);
    expect(healthy).not.toBeNull();
    const setItem = vi.spyOn(localStorage, "setItem");

    const oversized = JSON.stringify({
      ...JSON.parse(healthy ?? "{}"),
      columnOrder: [HUGE_ID],
    });
    localStorage.setItem(STORAGE_KEY, oversized);
    dispatchStorage(oversized);

    expect(setItem).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(healthy);
  });
});

describe("usePersistedTableViewState — a refused adoption clears the dedupe ref", () => {
  it("writes the reader's next edit even when it matches the last local write byte for byte", () => {
    const { result } = renderHook(() => useBlobView());
    act(() => result.current.setSort("date"));
    const healthy = localStorage.getItem(STORAGE_KEY);
    expect(healthy).not.toBeNull();

    const oversized = JSON.stringify({
      ...JSON.parse(healthy ?? "{}"),
      blob: HUGE_ID,
    });
    localStorage.setItem(STORAGE_KEY, oversized);
    dispatchStorage(oversized);
    expect(result.current.extras.blob).toBe(HUGE_ID);
    const setItem = vi.spyOn(localStorage, "setItem");

    act(() => result.current.setExtras({ blob: "" }));

    expect(setItem).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(healthy);
  });
});

const WIDTH_ONLY_PREFIX = "width-only:";

function isPrefixedWidthOnly(id: string): boolean {
  return id.startsWith(WIDTH_ONLY_PREFIX);
}

function useWidthOnlyView() {
  return usePersistedTableViewState<SortKey, SortDir, ColumnId, Extras>({
    columnIds: COLUMN_IDS,
    defaultExtras: { revealed: false, window: "7d" },
    defaultSortDir: "asc",
    defaultSortKey: "name",
    isWidthOnlyColumnId: isPrefixedWidthOnly,
    keyPrefix: "test:view:",
    parse,
    persistKey: "web",
    sortDirs: ["asc", "desc"],
  });
}

describe("usePersistedTableViewState — applied width-only widths past the ceiling", () => {
  const LONG_WIDTH_ONLY_WIDTHS = Object.fromEntries(
    Array.from({ length: 300 }, (_, i) => [
      `${WIDTH_ONLY_PREFIX}${i}-${"x".repeat(250)}`,
      200,
    ])
  );

  it("sheds them from the write, so the reader's next edit persists", () => {
    seedSavedView({ columnWidths: { a: 120, ...LONG_WIDTH_ONLY_WIDTHS } });
    expect(localStorage.getItem(STORAGE_KEY)?.length).toBeGreaterThan(
      MAX_SERIALIZED_TABLE_VIEW_LENGTH
    );
    const { result } = renderHook(() => useWidthOnlyView());

    act(() => result.current.toggleSortDir());

    expect(readSavedView().sortDir).toBe("desc");
    expect(readSavedView().columnWidths).toEqual({ a: 120 });
    expect(result.current.columnWidths).toEqual({
      a: 120,
      ...LONG_WIDTH_ONLY_WIDTHS,
    });
  });
});

describe("usePersistedTableViewState — the quota arm still swallows", () => {
  it("swallows a throwing setItem and writes again once it stops throwing", () => {
    const { result } = render("web");
    const setItem = vi
      .spyOn(localStorage, "setItem")
      .mockImplementationOnce(() => {
        throw new DOMException("quota", "QuotaExceededError");
      });

    expect(() => act(() => result.current.setSort("date"))).not.toThrow();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();

    act(() => result.current.toggleSortDir());
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(readSavedView().sortDir).toBe("desc");
  });
});
