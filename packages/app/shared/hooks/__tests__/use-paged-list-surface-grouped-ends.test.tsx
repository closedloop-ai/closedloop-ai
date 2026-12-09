// @vitest-environment jsdom

import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { GridTableV2CardList } from "@repo/design-system/components/ui/grid-table-v2-card-list";
import { renderGridTableV2GroupedRows } from "@repo/design-system/components/ui/grid-table-v2-grouped-rows";
import type { GridRenderRow } from "@repo/design-system/lib/grid-table-v2-tree";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import { cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePagedListSurface } from "../use-paged-list-surface";

vi.mock("../use-scroll-restore", () => ({
  useScrollRestore: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

type Row = { id: string };

describe("grouped near-end observer watches the band's last row (A1)", () => {
  it("A1 observes the last grid row of a band and re-targets when rows append", async () => {
    const observe = stubObserver();
    const { container, rerender } = render(gridRows(["a", "b"], false));
    renderGroupedHook(container);

    expect(observe.observe).toHaveBeenLastCalledWith(rowOf(container, "b"));

    rerender(gridRows(["a", "b", "c"], false));
    await waitFor(() =>
      expect(observe.observe).toHaveBeenLastCalledWith(rowOf(container, "c"))
    );
    expect(observe.unobserve).toHaveBeenCalledWith(rowOf(container, "b"));
  });

  it("A1 observes the band's after-row when the grid renders one", () => {
    const observe = stubObserver();
    const { container } = render(gridRows(["a", "b"], true));
    renderGroupedHook(container);

    expect(observe.observe).toHaveBeenLastCalledWith(
      container.querySelector('[data-testid="after-band"]')
    );
  });

  it("A1 observes the last card of a group and re-targets when cards append", async () => {
    const observe = stubObserver();
    const { container, rerender } = render(cardList(["a", "b"]));
    renderGroupedHook(container);

    expect(observe.observe).toHaveBeenLastCalledWith(rowOf(container, "b"));

    rerender(cardList(["a", "b", "c"]));
    await waitFor(() =>
      expect(observe.observe).toHaveBeenLastCalledWith(rowOf(container, "c"))
    );
    expect(observe.unobserve).toHaveBeenCalledWith(rowOf(container, "b"));
  });
});

function stubObserver() {
  const observe = vi.fn();
  const unobserve = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observe;
      unobserve = unobserve;
      disconnect = vi.fn();
    }
  );
  return { observe, unobserve };
}

function renderGroupedHook(container: HTMLElement) {
  const list: PagedListSource<Row, { groupBy: string }> = {
    queryIdentity: ["org-1", "issues"],
    restoreKey: "org-1:issues-scroll",
    loadingLabel: "Loading issues…",
    rows: [{ id: "a" }],
    total: 2,
    hasData: true,
    hasMore: true,
    loadedVersion: 1,
    isLoading: false,
    isFetching: false,
    isFetchingNextPage: false,
    isError: false,
    loadMore: vi.fn(),
    refetch: vi.fn(),
    batchColumns: [],
    groupRequest: { groupBy: "status" },
  };
  renderHook(() =>
    usePagedListSurface({
      source: list,
      scrollContainer: container,
      grouped: {
        hasMore: true,
        isFetching: false,
        isReady: true,
        loadedVersion: 1,
        loadMore: vi.fn(),
        onCellNearEnd: vi.fn(),
      },
    })
  );
}

function rowOf(container: HTMLElement, id: string): Element | null {
  return container.querySelector(`[data-testid="row-${id}"]`);
}

function band(ids: readonly string[]): GridTableV2Group<Row>[] {
  return [{ key: "todo", label: "Todo", items: ids.map((id) => ({ id })) }];
}

function toRenderRows(items: readonly Row[]): GridRenderRow<Row>[] {
  return items.map((item) => ({ item, rowId: item.id, tree: null }));
}

function gridRows(ids: readonly string[], withAfterRow: boolean) {
  return (
    <div>
      {renderGridTableV2GroupedRows<Row>({
        collapsedGroups: new Set(),
        columnCount: 1,
        flattenGridSiblings: toRenderRows,
        groupDropHandlers: () => ({}),
        groupHeaderNavigation: () => undefined,
        groups: band(ids),
        isNarrowList: false,
        pinLabel: false,
        leadReservesDisclosureTrack: false,
        renderAfterGroupRow: (key) =>
          withAfterRow ? <div data-testid="after-band" key={key} /> : null,
        renderGridItem: (row) => (
          <div data-testid={`row-${row.rowId}`} key={row.rowId} />
        ),
        showGroupCounts: false,
        staticTableSemantics: false,
        toggleGroup: () => undefined,
      })}
    </div>
  );
}

function cardList(ids: readonly string[]) {
  return (
    <GridTableV2CardList<Row>
      afterGroupNodes={new Map()}
      afterRowsNode={null}
      beginSiblingWalk={() => toRenderRows}
      collapsedGroups={new Set()}
      groupDropHandlers={() => ({})}
      groupIcon={null}
      groups={band(ids)}
      renderCardItem={(row) => (
        <div data-testid={`row-${row.rowId}`} key={row.rowId} />
      )}
      showGroupCounts={false}
      toggleGroup={() => undefined}
      ungroupedRows={[]}
    />
  );
}
