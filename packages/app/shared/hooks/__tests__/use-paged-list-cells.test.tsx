import {
  pagedListUiCellId,
  usePagedListCells,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import type {
  PagedListCellDescriptor,
  PagedListCellState,
} from "@repo/app/shared/lib/paged-list-source";
import type { RefetchOptions } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

type Row = { id: string };

const TODO: PagedListCellDescriptor = {
  id: "cell-todo",
  groupKey: "todo",
  count: 3,
};
const DONE: PagedListCellDescriptor = {
  id: "cell-done",
  groupKey: "done",
  count: 2,
};
const ACTIVE = [TODO, DONE];

function rowId(row: Row): string {
  return row.id;
}

function cellState(
  ids: readonly string[],
  overrides: Partial<PagedListCellState<Row>> = {}
): PagedListCellState<Row> {
  return {
    items: ids.map((id) => ({ id })),
    pageCount: 1,
    hasNextPage: false,
    isFetching: false,
    isFetchingNextPage: false,
    isLoading: false,
    isError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
  };
}

function renderCells(
  identity = "request-1",
  refetchGroups?: (options: RefetchOptions) => unknown
) {
  return renderHook(
    ({ id }) =>
      usePagedListCells<Row>({
        identity: id,
        active: ACTIVE,
        rowId,
        refetchGroups,
      }),
    { initialProps: { id: identity } }
  );
}

function enableBothCells(cells: ReturnType<typeof renderCells>) {
  act(() => cells.result.current.loadCell(pagedListUiCellId(TODO)));
  act(() => cells.result.current.loadCell(pagedListUiCellId(DONE)));
}

describe("usePagedListCells (ISS-13469)", () => {
  it("orders rows by cell, keeping a row two cells report once", () => {
    const cells = renderCells();

    act(() => {
      cells.result.current.onCellChange(DONE.id, cellState(["d1", "shared"]));
      cells.result.current.onCellChange(TODO.id, cellState(["t1", "shared"]));
    });

    expect(cells.result.current.rows.map(rowId)).toEqual([
      "t1",
      "shared",
      "d1",
    ]);
    expect(cells.result.current.restoreLoadedVersion).toBe(2);
  });

  it("drops every held cell when the request identity changes", () => {
    const cells = renderCells();
    act(() => cells.result.current.onCellChange(TODO.id, cellState(["t1"])));
    expect(cells.result.current.rows.map(rowId)).toEqual(["t1"]);

    cells.rerender({ id: "request-2" });

    expect(cells.result.current.rows).toEqual([]);
    expect(cells.result.current.cells[TODO.id]).toBeUndefined();
  });

  it("enables a cell the first time its rows are near, then continues it", () => {
    const cells = renderCells();
    const todoUiId = pagedListUiCellId(TODO);
    expect(cells.result.current.enabledCellIds.has(TODO.id)).toBe(false);

    act(() => cells.result.current.loadCell(todoUiId));
    expect(cells.result.current.enabledCellIds.has(TODO.id)).toBe(true);
    expect(cells.result.current.enabledCellIds.has(DONE.id)).toBe(false);

    const fetchNextPage = vi.fn();
    act(() =>
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t1"], { hasNextPage: true, fetchNextPage })
      )
    );
    act(() => cells.result.current.loadCell(todoUiId));
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("names a single-level cell by its empty secondary key too", () => {
    const cells = renderCells();

    act(() => cells.result.current.loadCell(JSON.stringify(["todo", ""])));

    expect(cells.result.current.enabledCellIds.has(TODO.id)).toBe(true);
  });

  it("restores into the next cell with more rows, skipping exhausted and failed ones", () => {
    const cells = renderCells();
    act(() => {
      cells.result.current.onCellChange(TODO.id, cellState(["t1"]));
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], { isError: true, hasNextPage: true })
      );
    });
    expect(cells.result.current.restoreHasMore).toBe(false);

    const fetchNextPage = vi.fn();
    act(() =>
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], { hasNextPage: true, fetchNextPage })
      )
    );
    expect(cells.result.current.restoreHasMore).toBe(true);

    act(() => cells.result.current.loadNextForRestore());
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("reports loading only for an enabled cell that has not answered", () => {
    const cells = renderCells();
    expect(cells.result.current.isLoading).toBe(false);

    act(() => cells.result.current.loadCell(pagedListUiCellId(TODO)));
    expect(cells.result.current.isLoading).toBe(true);

    act(() => cells.result.current.onCellChange(TODO.id, cellState(["t1"])));
    expect(cells.result.current.isLoading).toBe(false);
  });

  it("ISS-13034 reports a first page pending until every enabled cell answers, even once one cell has rows", () => {
    const cells = renderCells();
    expect(cells.result.current.isFirstPageLoading).toBe(true);

    enableBothCells(cells);
    act(() => cells.result.current.onCellChange(TODO.id, cellState(["t1"])));
    expect(cells.result.current.isLoading).toBe(false);
    expect(cells.result.current.isFirstPageLoading).toBe(true);

    act(() => cells.result.current.onCellChange(DONE.id, cellState(["d1"])));
    expect(cells.result.current.isFirstPageLoading).toBe(false);
  });

  it("ISS-13034 reports unloaded cells while a cell that is not enabled lacks its first page", () => {
    const cells = renderCells();
    act(() => cells.result.current.loadCell(pagedListUiCellId(TODO)));
    act(() => cells.result.current.onCellChange(TODO.id, cellState(["t1"])));
    expect(cells.result.current.isFirstPageLoading).toBe(false);
    expect(cells.result.current.hasUnloadedCells).toBe(true);

    act(() => cells.result.current.onCellChange(DONE.id, cellState(["d1"])));
    expect(cells.result.current.hasUnloadedCells).toBe(false);
  });

  it("ISS-13699 AC-1 identifies only a group's next-page fetch for loading rows", () => {
    const cells = renderCells();
    act(() => {
      cells.result.current.loadCell(pagedListUiCellId(TODO));
      cells.result.current.loadCell(pagedListUiCellId(DONE));
    });
    act(() => {
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t1"], { isFetching: true })
      );
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], {
          isFetching: true,
          isFetchingNextPage: true,
        })
      );
    });

    expect(cells.result.current.isFetching).toBe(true);
    expect(cells.result.current.isFetchingNextPage).toBe(true);
    expect([...cells.result.current.loadingCellIds]).toEqual(['["done",null]']);

    act(() =>
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], { isFetching: true })
      )
    );
    expect(cells.result.current.isFetchingNextPage).toBe(false);
    expect(cells.result.current.loadingCellIds.size).toBe(0);
  });

  it("re-reads the headers and every other enabled cell when a cell's re-read changes its rows", () => {
    const refetchGroups = vi.fn();
    const todoRefetch = vi.fn();
    const doneRefetch = vi.fn();
    const cells = renderCells("request-1", refetchGroups);
    enableBothCells(cells);
    act(() => {
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t1", "t2"], { refetch: todoRefetch })
      );
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], { refetch: doneRefetch })
      );
    });
    expect(refetchGroups).not.toHaveBeenCalled();

    act(() =>
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t2"], { refetch: todoRefetch })
      )
    );

    expect(refetchGroups).toHaveBeenCalledExactlyOnceWith({
      cancelRefetch: false,
    });
    expect(doneRefetch).toHaveBeenCalledExactlyOnceWith({
      cancelRefetch: false,
    });
    expect(todoRefetch).not.toHaveBeenCalled();
  });

  it("GR-8209-GROUP-RETRY re-reads only a failed cell and leaves a healthy cell's in-flight append running", () => {
    const failedRetry = vi.fn();
    const failedRefetch = vi.fn();
    const healthyRefetch = vi.fn();
    const healthyNextPage = vi.fn();
    const cells = renderCells();
    enableBothCells(cells);
    act(() => {
      cells.result.current.onCellChange(
        TODO.id,
        cellState([], {
          isError: true,
          refetch: failedRefetch,
          retryRead: failedRetry,
        })
      );
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], {
          fetchNextPage: healthyNextPage,
          hasNextPage: true,
          isFetching: true,
          isFetchingNextPage: true,
          refetch: healthyRefetch,
        })
      );
    });

    act(() => cells.result.current.retryFailedReads());

    expect(failedRetry).toHaveBeenCalledOnce();
    expect(failedRefetch).not.toHaveBeenCalled();
    expect(healthyRefetch).not.toHaveBeenCalled();
    expect(healthyNextPage).not.toHaveBeenCalled();
  });

  it("re-reads nothing for a first page, a next page, or a re-read that keeps the same rows", () => {
    const refetchGroups = vi.fn();
    const doneRefetch = vi.fn();
    const cells = renderCells("request-1", refetchGroups);
    enableBothCells(cells);
    act(() => {
      cells.result.current.onCellChange(
        TODO.id,
        cellState([], { pageCount: 0, isLoading: true })
      );
      cells.result.current.onCellChange(
        DONE.id,
        cellState(["d1"], { refetch: doneRefetch })
      );
    });

    act(() => cells.result.current.onCellChange(TODO.id, cellState(["t1"])));
    act(() =>
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t1", "t2"], { pageCount: 2 })
      )
    );
    act(() =>
      cells.result.current.onCellChange(
        TODO.id,
        cellState(["t2", "t1"], { pageCount: 2 })
      )
    );

    expect(refetchGroups).not.toHaveBeenCalled();
    expect(doneRefetch).not.toHaveBeenCalled();
  });
});
