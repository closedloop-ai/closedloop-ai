import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DocumentColumn, useColumnVisibility } from "../use-column-visibility";
import {
  COLUMNS,
  ORDER_KEY,
  STORAGE_KEY,
} from "./use-column-visibility.test-support";

afterEach(() => {
  localStorage.clear();
});

describe("useColumnVisibility column order (FEA-4165)", () => {
  it("reorders the visible columns and persists the new order", () => {
    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Type,
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
    ]);

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
        DocumentColumn.Assignee,
      ]);
    });

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
  });

  it("restores a persisted order on mount", () => {
    localStorage.setItem(
      ORDER_KEY,
      JSON.stringify([
        DocumentColumn.Assignee,
        DocumentColumn.Priority,
        DocumentColumn.Type,
      ])
    );

    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
      DocumentColumn.Type,
    ]);
  });

  it("keeps a hidden column's remembered slot when only the visible subset reorders", () => {
    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: false,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Type,
      DocumentColumn.Priority,
    ]);

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
      ]);
    });

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Type,
    ]);
    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Assignee,
      DocumentColumn.Type,
    ]);
  });

  it("preserves a moved-then-hidden column's slot across a later reorder", () => {
    localStorage.setItem(
      ORDER_KEY,
      JSON.stringify([
        DocumentColumn.Assignee,
        DocumentColumn.Type,
        DocumentColumn.Priority,
      ])
    );

    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: false,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
      ]);
    });

    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
      DocumentColumn.Type,
    ]);
  });

  it("ignores an unknown id in a restored order when arranging the drawn columns", () => {
    localStorage.setItem(
      ORDER_KEY,
      JSON.stringify(["not-a-column", DocumentColumn.Priority])
    );

    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
  });

  it("leaves order at the canonical default and ignores reorders when ordering is disabled", () => {
    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
        DocumentColumn.Assignee,
      ]);
    });

    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Type,
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
    ]);
    const storedVisibility = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}"
    );
    expect(Array.isArray(storedVisibility)).toBe(false);
  });

  it.each([
    ["a JSON object", JSON.stringify({ [DocumentColumn.Priority]: 0 })],
    ["a JSON number", JSON.stringify(5)],
    ["a JSON string", JSON.stringify("priority")],
    ["an array with non-string members", JSON.stringify([1, 2, 3])],
  ])(
    "falls back to the canonical order when the persisted order is %s",
    (_label, stored) => {
      localStorage.setItem(ORDER_KEY, stored);

      const { result } = renderHook(() =>
        useColumnVisibility({
          storageKey: STORAGE_KEY,
          orderStorageKey: ORDER_KEY,
          columns: COLUMNS,
          defaults: {
            [DocumentColumn.Type]: true,
            [DocumentColumn.Assignee]: true,
            [DocumentColumn.Priority]: true,
          },
        })
      );

      expect(result.current.visibleColumns).toEqual([
        DocumentColumn.Type,
        DocumentColumn.Assignee,
        DocumentColumn.Priority,
      ]);
    }
  );

  it("backfills a column the stored visibility record predates instead of hiding it", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        [DocumentColumn.Type]: true,
        [DocumentColumn.Assignee]: true,
      })
    );

    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(result.current.visibleColumns).toContain(DocumentColumn.Priority);
    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Type,
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
    ]);
  });

  it("resets the column order back to canonical", () => {
    const { result } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Assignee,
        DocumentColumn.Type,
      ]);
    });
    expect(result.current.visibleColumns[0]).toBe(DocumentColumn.Priority);

    act(() => {
      result.current.resetColumnOrder();
    });
    expect(result.current.visibleColumns).toEqual([
      DocumentColumn.Type,
      DocumentColumn.Assignee,
      DocumentColumn.Priority,
    ]);
  });
});

describe("useColumnVisibility malformed persisted visibility (ISS-8533)", () => {
  it("RED: a stored null does not throw, and toggling still works", () => {
    localStorage.setItem(STORAGE_KEY, "null");

    const { result } = renderHook(() =>
      useColumnVisibility({ storageKey: STORAGE_KEY, columns: COLUMNS })
    );

    expect(() =>
      act(() => {
        result.current.toggleColumn(DocumentColumn.Priority);
      })
    ).not.toThrow();
  });

  it("PIN: a legitimately PARTIAL record survives untouched", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ [DocumentColumn.Priority]: false })
    );

    const { result } = renderHook(() =>
      useColumnVisibility({ storageKey: STORAGE_KEY, columns: COLUMNS })
    );

    expect(result.current.userVisibility).toEqual({
      [DocumentColumn.Priority]: false,
    });
    expect(result.current.visibility[DocumentColumn.Priority]).toBe(false);
    expect(result.current.visibility[DocumentColumn.Assignee]).toBe(true);
  });

  it("RED: ONE non-boolean member rejects the WHOLE record, not just that key", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        [DocumentColumn.Priority]: "false",
        [DocumentColumn.Assignee]: false,
      })
    );

    const { result } = renderHook(() =>
      useColumnVisibility({ storageKey: STORAGE_KEY, columns: COLUMNS })
    );

    expect(result.current.userVisibility[DocumentColumn.Assignee]).toBe(true);
    expect(result.current.visibility[DocumentColumn.Priority]).toBe(true);
  });
});
