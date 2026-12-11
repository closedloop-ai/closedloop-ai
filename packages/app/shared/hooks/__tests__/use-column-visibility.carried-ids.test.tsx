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

const FUTURE_COLUMN = DocumentColumn.DueDate;

const WIDER_COLUMNS = [...COLUMNS, FUTURE_COLUMN] as const;

describe("useColumnVisibility carried column ids (ISS-9908)", () => {
  it("keeps a carried id at its exact stored slot through a reorder", () => {
    const { result } = renderWithCarriedOrder();

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
        DocumentColumn.Assignee,
      ]);
    });

    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([
      DocumentColumn.Priority,
      FUTURE_COLUMN,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
  });

  it("puts the carried column back where the reader left it on the build that has it", () => {
    const { result } = renderWithCarriedOrder();

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
        DocumentColumn.Assignee,
      ]);
    });

    const { result: wider } = renderHook(() =>
      useColumnVisibility({
        storageKey: STORAGE_KEY,
        orderStorageKey: ORDER_KEY,
        columns: WIDER_COLUMNS,
        defaults: {
          [DocumentColumn.Type]: true,
          [DocumentColumn.Assignee]: true,
          [DocumentColumn.Priority]: true,
        },
      })
    );

    expect(wider.current.visibleColumns).toEqual([
      DocumentColumn.Priority,
      FUTURE_COLUMN,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
  });

  it("never lets a carried id reach the render path on the build that lacks it", () => {
    const { result } = renderWithCarriedOrder();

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
  });

  it("refuses a caller-supplied id that is neither a column of this table nor already stored", () => {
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
        DocumentColumn.Type,
        DocumentColumn.Assignee,
        "caller-injected",
      ]);
    });

    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([
      DocumentColumn.Priority,
      DocumentColumn.Type,
      DocumentColumn.Assignee,
    ]);
  });

  it("still discards carried ids on reset, deliberately", () => {
    const { result } = renderWithCarriedOrder();

    act(() => {
      result.current.reorderColumns([
        DocumentColumn.Priority,
        DocumentColumn.Type,
        DocumentColumn.Assignee,
      ]);
    });

    act(() => {
      result.current.resetColumnOrder();
    });

    expect(JSON.parse(localStorage.getItem(ORDER_KEY) ?? "[]")).toEqual([]);
  });
});

function renderWithCarriedOrder() {
  localStorage.setItem(
    ORDER_KEY,
    JSON.stringify([
      DocumentColumn.Type,
      FUTURE_COLUMN,
      DocumentColumn.Priority,
    ])
  );
  return renderHook(() =>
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
}
