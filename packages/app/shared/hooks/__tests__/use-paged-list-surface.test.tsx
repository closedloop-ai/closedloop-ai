// @vitest-environment jsdom

import { CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS } from "@repo/app/shared/lib/list-near-end";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePagedListSurface } from "../use-paged-list-surface";

const mocks = vi.hoisted(() => ({
  restore: vi.fn(),
}));
vi.mock("../use-scroll-restore", () => ({
  useScrollRestore: mocks.restore,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function source(): PagedListSource<{ id: string }, { groupBy: string }> {
  return {
    queryIdentity: ["org-1", "issues"],
    restoreKey: "org-1:issues-scroll",
    loadingLabel: "Loading issues…",
    rows: [{ id: "one" }],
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
  };
}

describe("AC-1 shared paged list surface", () => {
  it("starts a changed request at the top after the source becomes ready", () => {
    const container = globalThis.document.createElement("div");
    const initial = source();
    container.scrollTop = 120;
    const { rerender } = renderHook(
      ({ list }) =>
        usePagedListSurface({ source: list, scrollContainer: container }),
      { initialProps: { list: initial } }
    );
    expect(container.scrollTop).toBe(120);

    rerender({
      list: {
        ...initial,
        queryIdentity: ["org-1", "issues", "priority"],
        hasData: false,
        isFetching: false,
        isLoading: false,
      },
    });
    expect(container.scrollTop).toBe(120);

    rerender({
      list: {
        ...initial,
        queryIdentity: ["org-1", "issues", "priority"],
        isFetching: true,
      },
    });
    expect(container.scrollTop).toBe(0);
  });

  it("preserves the scroll position on a new restore key and after an absent source", () => {
    const container = globalThis.document.createElement("div");
    const initial = source();
    const initialProps: { list?: ReturnType<typeof source> } = {
      list: initial,
    };
    const { rerender } = renderHook(
      ({
        list,
      }: {
        list?: PagedListSource<{ id: string }, { groupBy: string }>;
      }) => usePagedListSurface({ source: list, scrollContainer: container }),
      { initialProps }
    );
    container.scrollTop = 150;
    rerender({
      list: {
        ...initial,
        queryIdentity: ["org-2", "issues"],
        restoreKey: "org-2:issues-scroll",
      },
    });
    expect(container.scrollTop).toBe(150);

    rerender({ list: undefined });
    container.scrollTop = 90;
    rerender({
      list: {
        ...initial,
        queryIdentity: ["org-1", "issues", "priority"],
      },
    });
    expect(container.scrollTop).toBe(90);
  });

  it("replays the flat source's continuation through the existing restore hook", () => {
    const list = source();
    const container = globalThis.document.createElement("div");
    renderHook(() =>
      usePagedListSurface({ source: list, scrollContainer: container })
    );
    expect(mocks.restore).toHaveBeenLastCalledWith(
      "org-1:issues-scroll",
      container,
      {
        hasMore: true,
        isFetching: false,
        isReady: true,
        loadedVersion: 1,
        loadMore: list.loadMore,
      }
    );
    const continuation = mocks.restore.mock.lastCall?.[2];
    continuation.loadMore();
    expect(list.loadMore).toHaveBeenCalledOnce();
  });

  it("session AC-005 (ISS-13697 Daveth ruling) requests a flat next page at the near end during a background refetch", () => {
    const container = globalThis.document.createElement("div");
    Object.defineProperties(container, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 300 },
    });
    const loadMore = vi.fn();
    const initial = { ...source(), isFetching: true, loadMore };
    const { rerender } = renderHook(
      ({ list }) =>
        usePagedListSurface({ source: list, scrollContainer: container }),
      { initialProps: { list: initial } }
    );

    act(() => {
      container.scrollTop = 200;
      container.dispatchEvent(new Event("scroll"));
    });
    expect(loadMore).toHaveBeenCalledOnce();
    rerender({
      list: { ...initial, isFetchingNextPage: true },
    });
    act(() => container.dispatchEvent(new Event("scroll")));
    expect(loadMore).toHaveBeenCalledOnce();
  });

  it("does not restart a loaded-page refetch from the automatic near-end check", () => {
    const container = globalThis.document.createElement("div");
    Object.defineProperties(container, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 300 },
    });
    container.scrollTop = 200;
    const loadMore = vi.fn();
    const initial = { ...source(), isFetching: true, loadMore };
    const { rerender } = renderHook(
      ({ list }) =>
        usePagedListSurface({ source: list, scrollContainer: container }),
      { initialProps: { list: initial } }
    );

    expect(loadMore).not.toHaveBeenCalled();
    act(() => container.dispatchEvent(new Event("scroll")));
    expect(loadMore).toHaveBeenCalledOnce();

    rerender({ list: { ...initial, isFetching: false } });
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  it("session AC-006 (ISS-13697 Daveth ruling) observes grouped cells through the rest-lookahead prefetch (ISS-14526) and restores their continuation", async () => {
    const emit = vi.fn();
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    const observerOptions = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(
          callback: IntersectionObserverCallback,
          options?: IntersectionObserverInit
        ) {
          emit.mockImplementation(callback);
          observerOptions(options);
        }
        observe = observe;
        unobserve = unobserve;
        disconnect = disconnect;
      }
    );
    const container = globalThis.document.createElement("div");
    const cell = globalThis.document.createElement("div");
    cell.dataset.gridCellId = "cell-1";
    const end = globalThis.document.createElement("span");
    cell.append(end);
    container.append(cell);
    const list = { ...source(), groupRequest: { groupBy: "status" } };
    const loadMore = vi.fn();
    const onCellNearEnd = vi.fn();
    renderHook(() =>
      usePagedListSurface({
        source: list,
        scrollContainer: container,
        grouped: {
          hasMore: true,
          isFetching: false,
          isReady: true,
          loadedVersion: 1,
          loadMore,
          onCellNearEnd,
        },
      })
    );
    expect(observe).toHaveBeenCalledWith(end);
    expect(observerOptions).toHaveBeenCalledWith({
      root: container,
      rootMargin: `0px 0px ${CONTINUOUS_SCROLL_REST_LOOKAHEAD_VIEWPORTS * 100}% 0px`,
    });
    expect(mocks.restore.mock.lastCall?.[2]).toMatchObject({
      loadedVersion: 1,
      loadMore,
    });

    const nextEnd = globalThis.document.createElement("span");
    cell.replaceChildren(nextEnd);
    await waitFor(() => expect(observe).toHaveBeenLastCalledWith(nextEnd));
    expect(unobserve).toHaveBeenCalledWith(end);
    act(() => emit([{ isIntersecting: true, target: nextEnd }], {}));
    expect(onCellNearEnd).toHaveBeenCalledExactlyOnceWith("cell-1");
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("loads visible grouped cells without IntersectionObserver and removes its scroll listener", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const container = globalThis.document.createElement("div");
    for (const id of ["cell-1", "cell-2"]) {
      const cell = globalThis.document.createElement("div");
      cell.dataset.gridCellId = id;
      cell.append(globalThis.document.createElement("span"));
      container.append(cell);
    }
    const onCellNearEnd = vi.fn();
    const list = { ...source(), groupRequest: { groupBy: "project" } };
    const { unmount } = renderHook(() =>
      usePagedListSurface({
        source: list,
        scrollContainer: container,
        grouped: {
          hasMore: true,
          isFetching: false,
          isReady: true,
          loadedVersion: 0,
          loadMore: vi.fn(),
          onCellNearEnd,
        },
      })
    );
    expect(onCellNearEnd.mock.calls.map(([id]) => id)).toEqual([
      "cell-1",
      "cell-2",
    ]);
    unmount();
    container.dispatchEvent(new Event("scroll"));
    expect(onCellNearEnd).toHaveBeenCalledTimes(2);
  });
});
