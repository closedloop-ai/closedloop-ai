// @vitest-environment jsdom

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { DocumentsKeysetCells } from "@repo/app/documents/components/index/documents-keyset-cells";
import type { DocumentsKeysetRequest } from "@repo/app/documents/lib/documents-keyset-read";
import {
  pagedListCellId,
  pagedListUiCellIdFromKeys,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import { usePagedListGroupCollection } from "@repo/app/shared/hooks/use-paged-list-group-collection";
import { usePagedListSurface } from "@repo/app/shared/hooks/use-paged-list-surface";
import { CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS } from "@repo/app/shared/lib/list-near-end";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createWrapper } from "@repo/app/shared/test-utils";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({ get: api.get }),
}));

type Collection = ReturnType<
  typeof usePagedListGroupCollection<
    DocumentWithProject,
    DocumentsKeysetRequest
  >
>;

const GROUPS = [
  { key: "done", count: 3 },
  { key: "todo", count: 1 },
];
const REQUEST: DocumentsKeysetRequest = {
  expression: { version: LIST_QUERY_EXPRESSION_VERSION },
  groupBy: "statusRoot",
  limit: 1,
  scope: {},
};
const CONTROLS = {
  collapsedGroups: {},
  groupBy: "status",
  groupOrder: "custom",
  secondaryGroupBy: "none",
  secondaryGroupOrder: "asc",
} as const;

describe("session AC-005 (ISS-13697 Daveth ruling) grouped Documents real-query continuation", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("starts the next group page before a held refetch settles and retains refreshed rows", async () => {
    let holdRefetch = false;
    let revision = 0;
    let releaseHeldRefetch:
      | ((page: ReturnType<typeof documentPage>) => void)
      | undefined;
    api.get.mockImplementation((path: string) => {
      const url = new URL(path, "https://api.test");
      if (url.searchParams.get("groupKey") !== "done") {
        throw new Error("The other group must stay idle");
      }
      const cursor = url.searchParams.get("cursor");
      if (cursor === "k1") {
        return Promise.resolve(documentPage(["second"], "k2"));
      }
      if (cursor === "k2") {
        return Promise.resolve(documentPage(["third"]));
      }
      if (holdRefetch) {
        return new Promise((resolve) => {
          releaseHeldRefetch = resolve;
        });
      }
      return Promise.resolve(
        documentPage([revision === 0 ? "first" : "first-refreshed"], "k1")
      );
    });
    let collection: Collection | undefined;
    function GroupedReader() {
      const cells = usePagedListGroupCollection({
        controls: CONTROLS,
        groups: GROUPS,
        reader: DocumentsKeysetCells,
        request: REQUEST,
        rowId: (row: DocumentWithProject) => row.id,
      });
      collection = cells;
      return (
        <>
          {cells.sources}
          <button
            onClick={() => cells.loadCell(pagedListUiCellIdFromKeys("done"))}
            type="button"
          >
            Near end
          </button>
        </>
      );
    }

    render(<GroupedReader />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByRole("button", { name: "Near end" }));
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual(["first"])
    );
    fireEvent.click(screen.getByRole("button", { name: "Near end" }));
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual(["first", "second"])
    );

    holdRefetch = true;
    revision = 1;
    act(() => collection?.cells[pagedListCellId("done", null)]?.refetch());
    await waitFor(() => expect(releaseHeldRefetch).toBeTypeOf("function"));
    await waitFor(() =>
      expect(collection?.cells[pagedListCellId("done", null)]?.isFetching).toBe(
        true
      )
    );
    holdRefetch = false;
    fireEvent.click(screen.getByRole("button", { name: "Near end" }));
    await waitFor(() =>
      expect(
        api.get.mock.calls.some(
          ([path]) =>
            new URL(path, "https://api.test").searchParams.get("cursor") ===
            "k2"
        )
      ).toBe(true)
    );
    expect(releaseHeldRefetch).toBeTypeOf("function");
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual([
        "first-refreshed",
        "second",
        "third",
      ])
    );
    await act(async () => releaseHeldRefetch?.(documentPage(["stale"], "k1")));
    expect(collection?.rows.map((row) => row.id)).toEqual([
      "first-refreshed",
      "second",
      "third",
    ]);
    expect(
      api.get.mock.calls.some(
        ([path]) =>
          new URL(path, "https://api.test").searchParams.get("groupKey") ===
          "todo"
      )
    ).toBe(false);
  }, 15_000);

  it("keeps an already visible group's refetch until a new observer reach", async () => {
    let holdRefetch = false;
    let revision = 0;
    let releaseHeldRefetch:
      | ((page: ReturnType<typeof documentPage>) => void)
      | undefined;
    api.get.mockImplementation((path: string) => {
      const url = new URL(path, "https://api.test");
      if (url.searchParams.get("groupKey") !== "done") {
        throw new Error("The other group must stay idle");
      }
      const cursor = url.searchParams.get("cursor");
      if (cursor === "k1") {
        return Promise.resolve(documentPage(["second"], "k2"));
      }
      if (cursor === "k2") {
        return Promise.resolve(documentPage(["third"]));
      }
      if (holdRefetch) {
        return new Promise((resolve) => {
          releaseHeldRefetch = resolve;
        });
      }
      return Promise.resolve(
        documentPage([revision === 0 ? "first" : "first-refreshed"], "k1")
      );
    });

    let autoOnObserve = false;
    let observeCount = 0;
    let doneEnd: HTMLElement | undefined;
    let latestCallback: IntersectionObserverCallback | undefined;
    let activeObserver: IntersectionObserver | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class implements IntersectionObserver {
        readonly root: Element | Document | null;
        readonly rootMargin: string;
        readonly scrollMargin: string;
        readonly thresholds: readonly number[] = [0];
        private readonly callback: IntersectionObserverCallback;
        constructor(
          callback: IntersectionObserverCallback,
          options: IntersectionObserverInit = {}
        ) {
          this.callback = callback;
          this.root = options.root ?? null;
          this.rootMargin = options.rootMargin ?? "0px";
          this.scrollMargin = options.scrollMargin ?? "0px";
          latestCallback = callback;
          activeObserver = this;
          expect(options.rootMargin).toBe(
            `0px 0px ${CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS * 100}% 0px`
          );
        }
        observe(target: Element) {
          observeCount += 1;
          if (autoOnObserve && target === doneEnd) {
            queueMicrotask(() =>
              this.callback([intersectionEntry(target)], this)
            );
          }
        }
        disconnect = vi.fn();
        unobserve = vi.fn();
        takeRecords = () => [];
      }
    );

    let collection: Collection | undefined;
    const doneId = pagedListUiCellIdFromKeys("done");
    const idleId = pagedListUiCellIdFromKeys("todo");
    function GroupedReader() {
      const [scrollContainer, setScrollContainer] =
        useState<HTMLDivElement | null>(null);
      const cells = usePagedListGroupCollection({
        controls: CONTROLS,
        groups: GROUPS,
        reader: DocumentsKeysetCells,
        request: REQUEST,
        rowId: (row: DocumentWithProject) => row.id,
        scrollContainer,
      });
      collection = cells;
      const source: PagedListSource<
        DocumentWithProject,
        DocumentsKeysetRequest
      > = {
        queryIdentity: [REQUEST],
        restoreKey: null,
        loadingLabel: "Loading documents…",
        rows: cells.rows,
        total: 4,
        hasData: cells.rows.length > 0,
        hasMore: cells.restoreHasMore,
        loadedVersion: cells.restoreLoadedVersion,
        isLoading: cells.isLoading,
        isFetching: cells.isFetching,
        isFetchingNextPage: cells.isFetchingNextPage,
        isError: cells.isError,
        loadMore: cells.loadNextForRestore,
        refetch: cells.refetch,
        groupRequest: REQUEST,
        batchColumns: [],
      };
      usePagedListSurface({
        source,
        scrollContainer,
        grouped: cells.groupedContinuation,
      });
      return (
        <div ref={setScrollContainer}>
          <div data-grid-cell-id={doneId}>
            <span data-testid="done-end" />
          </div>
          <div data-grid-cell-id={idleId}>
            <span data-testid="idle-end" />
          </div>
          {cells.sources}
        </div>
      );
    }

    render(<GroupedReader />, { wrapper: createWrapper() });
    doneEnd = screen.getByTestId("done-end");
    await waitFor(() => expect(latestCallback).toBeTypeOf("function"));
    const reachDone = () => {
      const target = screen.getByTestId("done-end");
      const observer = activeObserver;
      if (!observer) {
        throw new Error("The grouped observer was not attached");
      }
      act(() => latestCallback?.([intersectionEntry(target)], observer));
    };
    reachDone();
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual(["first"])
    );
    reachDone();
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual(["first", "second"])
    );

    const observedBeforeRefetch = observeCount;
    autoOnObserve = true;
    holdRefetch = true;
    revision = 1;
    act(() => collection?.cells[pagedListCellId("done", null)]?.refetch());
    await waitFor(() => expect(releaseHeldRefetch).toBeTypeOf("function"));
    await waitFor(() =>
      expect(collection?.cells[pagedListCellId("done", null)]?.isFetching).toBe(
        true
      )
    );
    await act(async () => Promise.resolve());
    expect(
      api.get.mock.calls.some(
        ([path]) =>
          new URL(path, "https://api.test").searchParams.get("cursor") === "k2"
      )
    ).toBe(false);
    expect(observeCount).toBe(observedBeforeRefetch);

    holdRefetch = false;
    reachDone();
    await waitFor(() =>
      expect(
        api.get.mock.calls.some(
          ([path]) =>
            new URL(path, "https://api.test").searchParams.get("cursor") ===
            "k2"
        )
      ).toBe(true)
    );
    await waitFor(() =>
      expect(collection?.rows.map((row) => row.id)).toEqual([
        "first-refreshed",
        "second",
        "third",
      ])
    );
    await act(async () => releaseHeldRefetch?.(documentPage(["stale"], "k1")));
    expect(collection?.rows.map((row) => row.id)).toEqual([
      "first-refreshed",
      "second",
      "third",
    ]);
    expect(
      api.get.mock.calls.some(
        ([path]) =>
          new URL(path, "https://api.test").searchParams.get("groupKey") ===
          "todo"
      )
    ).toBe(false);
  }, 15_000);
});

function documentPage(ids: readonly string[], nextCursor?: string) {
  return {
    hasMore: nextCursor !== undefined,
    items: ids.map((id) => createMockDocument({ id })),
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: 1,
      now: "2026-11-04T18:00:00.000Z",
    },
    ...(nextCursor === undefined ? {} : { nextCursor }),
  };
}

function intersectionEntry(target: Element): IntersectionObserverEntry {
  const bounds = target.getBoundingClientRect();
  return {
    boundingClientRect: bounds,
    intersectionRatio: 1,
    intersectionRect: bounds,
    isIntersecting: true,
    rootBounds: null,
    target,
    time: 0,
  };
}
