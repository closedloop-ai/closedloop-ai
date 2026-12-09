import type { PagedListPage } from "@repo/app/shared/lib/paged-list-source";
import {
  createTestQueryClient,
  createWrapper,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  snapshot: {
    isLoaded: true,
    orgId: "org-a" as string | null,
    userId: "user-1" as string | null,
    getToken: () => Promise.resolve(null),
  },
}));

vi.mock("@repo/app/shared/auth/use-auth-snapshot", () => ({
  useOptionalAuthSnapshot: () => auth.snapshot,
}));

import {
  usePagedListLoadMore,
  usePagedListPages,
  usePagedListWalk,
} from "@repo/app/shared/hooks/use-paged-list-source";
import { usePagedListSurface } from "@repo/app/shared/hooks/use-paged-list-surface";

type Row = { id: string; org?: string };
type Page = PagedListPage<Row>;

const REQUEST = { filter: "open" };

function rowId(row: Row): string {
  return row.id;
}

function page(
  ids: readonly string[],
  next?: string,
  extra: Partial<Page> = {}
): Page {
  return {
    items: ids.map((id) => ({ id })),
    hasMore: next !== undefined,
    ...(next === undefined ? {} : { nextCursor: next }),
    ...extra,
  };
}

function renderWalk(
  readPage: (cursor: string | null) => Promise<Page>,
  initialRequest: unknown = REQUEST
) {
  return renderHook(
    ({ request }) =>
      usePagedListWalk(
        usePagedListPages({
          queryScope: ["paged-list-test"],
          request,
          readPage,
          enabled: true,
        }),
        rowId
      ),
    { wrapper: createWrapper(), initialProps: { request: initialRequest } }
  );
}

describe("usePagedListPages + usePagedListWalk (ISS-13469)", () => {
  beforeEach(() => {
    auth.snapshot.orgId = "org-a";
    auth.snapshot.userId = "user-1";
  });

  it("AC-1: appends pages in server order and keeps the first page's total", async () => {
    const readPage = vi.fn(async (cursor: string | null) =>
      cursor === null ? page(["c", "b"], "k1", { total: 3 }) : page(["a"])
    );
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    expect(walk.result.current.rows.map(rowId)).toEqual(["c", "b"]);
    expect(walk.result.current.total).toBe(3);
    expect(walk.result.current.hasMore).toBe(true);
    expect(walk.result.current.loadedVersion).toBe(1);

    act(() => walk.result.current.loadMore());

    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(2));
    expect(readPage).toHaveBeenLastCalledWith("k1");
    expect(walk.result.current.rows.map(rowId)).toEqual(["c", "b", "a"]);
    expect(walk.result.current.total).toBe(3);
    expect(walk.result.current.hasMore).toBe(false);
  });

  it("serves a row a tied sort repeats across a page boundary once, where it was first seen", async () => {
    const readPage = vi.fn(async (cursor: string | null) =>
      cursor === null ? page(["t1", "t2"], "k1") : page(["t2", "t3"])
    );
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    act(() => walk.result.current.loadMore());

    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(2));
    expect(walk.result.current.rows.map(rowId)).toEqual(["t1", "t2", "t3"]);
  });

  it("session AC-006 (ISS-13697 Daveth ruling) issues only one continuation while near-end signals repeat", async () => {
    let finish: ((value: Page) => void) | undefined;
    const readPage = vi.fn((cursor: string | null) =>
      cursor === null
        ? Promise.resolve(page(["a"], "k1"))
        : new Promise<Page>((resolve) => {
            finish = resolve;
          })
    );
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(walk.result.current.isFetching).toBe(true));
    act(() => {
      walk.result.current.loadMore();
      walk.result.current.loadMore();
    });

    expect(readPage).toHaveBeenCalledTimes(2);
    await act(async () => finish?.(page(["b"])));
    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(2));
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it("session AC-005 (ISS-13697 Daveth ruling) starts the next page before a delayed refetch finishes, even before its render commits", async () => {
    let holdRefetch = false;
    let revision = 0;
    let resolveHeldRefetch: ((value: Page) => void) | undefined;
    let resolveThirdPage: ((value: Page) => void) | undefined;
    let thirdPageReads = 0;
    const readPage = vi.fn((cursor: string | null) => {
      if (cursor === null && holdRefetch) {
        return new Promise<Page>((resolve) => {
          resolveHeldRefetch = resolve;
        });
      }
      if (cursor === null) {
        return Promise.resolve(
          page([revision === 0 ? "first" : "first-refreshed"], "k1")
        );
      }
      if (cursor === "k1") {
        return Promise.resolve(page(["second"], "k2"));
      }
      thirdPageReads += 1;
      if (thirdPageReads > 1) {
        return Promise.resolve(page(["third"]));
      }
      return new Promise<Page>((resolve) => {
        resolveThirdPage = resolve;
      });
    });
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(2));
    expect(walk.result.current.rows.map(rowId)).toEqual(["first", "second"]);

    const loadMoreBeforeRefetch = walk.result.current.loadMore;
    holdRefetch = true;
    revision = 1;
    act(() => {
      walk.result.current.refetch();
    });
    await waitFor(() => expect(resolveHeldRefetch).toBeTypeOf("function"));
    holdRefetch = false;
    act(() => loadMoreBeforeRefetch());

    await waitFor(() =>
      expect(readPage.mock.calls.some(([cursor]) => cursor === "k2")).toBe(true)
    );
    expect(resolveHeldRefetch).toBeTypeOf("function");
    await act(async () => resolveHeldRefetch?.(page(["stale"], "k1")));
    await act(async () => resolveThirdPage?.(page(["third"])));
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual([
        "first-refreshed",
        "second",
        "third",
      ])
    );
    expect(walk.result.current.rows.map(rowId)).toEqual([
      "first-refreshed",
      "second",
      "third",
    ]);
  });

  it("session AC-005 allows a new continuation after an invalidation cancels the prioritized page", async () => {
    const queryClient = createTestQueryClient();
    let holdRefetch = false;
    let heldRefetchReads = 0;
    let continuationReads = 0;
    let releaseHeldRefetch: ((value: Page) => void) | undefined;
    let releaseInvalidationRefetch: ((value: Page) => void) | undefined;
    let releaseCanceledContinuation: ((value: Page) => void) | undefined;
    const readPage = vi.fn((cursor: string | null) => {
      if (cursor === null && holdRefetch) {
        return new Promise<Page>((resolve) => {
          heldRefetchReads += 1;
          if (heldRefetchReads === 1) {
            releaseHeldRefetch = resolve;
          } else {
            releaseInvalidationRefetch = resolve;
          }
        });
      }
      if (cursor === null) {
        return Promise.resolve(
          page([continuationReads === 0 ? "first" : "first-refreshed"], "k1")
        );
      }
      continuationReads += 1;
      if (continuationReads === 1) {
        return new Promise<Page>((resolve) => {
          releaseCanceledContinuation = resolve;
        });
      }
      return Promise.resolve(page(["second"]));
    });
    const walk = renderHook(
      () =>
        usePagedListWalk(
          usePagedListPages({
            queryScope: ["paged-list-invalidation-test"],
            request: REQUEST,
            readPage,
            enabled: true,
          }),
          rowId
        ),
      { wrapper: createWrapperWithClient(queryClient) }
    );
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    holdRefetch = true;
    act(() => {
      walk.result.current.refetch();
      return undefined;
    });
    await waitFor(() => expect(releaseHeldRefetch).toBeTypeOf("function"));
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(continuationReads).toBe(1));

    let invalidation: Promise<void> | undefined;
    act(() => {
      invalidation = queryClient.invalidateQueries({
        queryKey: ["paged-list-invalidation-test"],
      });
    });
    await waitFor(() =>
      expect(releaseInvalidationRefetch).toBeTypeOf("function")
    );
    holdRefetch = false;
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(continuationReads).toBe(2));
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual([
        "first-refreshed",
        "second",
      ])
    );

    await act(async () => {
      await invalidation;
      releaseHeldRefetch?.(page(["stale-refetch"], "k1"));
      releaseInvalidationRefetch?.(page(["stale-invalidation"], "k1"));
      releaseCanceledContinuation?.(page(["stale-continuation"]));
      await Promise.resolve();
    });
    expect(walk.result.current.rows.map(rowId)).toEqual([
      "first-refreshed",
      "second",
    ]);
  });

  it("prioritizes a real bottom reach without retriggering on a no-progress replay scroll", async () => {
    const container = globalThis.document.createElement("div");
    let scrollHeight = 600;
    Object.defineProperties(container, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, get: () => scrollHeight },
    });
    let holdFirstPage = false;
    let heldFirstPages = 0;
    let secondPageReads = 0;
    let thirdPageReads = 0;
    let releaseFirstPage: ((page: Page) => void) | undefined;
    let releaseReplay: ((page: Page) => void) | undefined;
    let releaseSecondPage: ((page: Page) => void) | undefined;
    let releaseThirdPage: ((page: Page) => void) | undefined;
    const readPage = vi.fn((cursor: string | null) => {
      if (cursor === null && holdFirstPage) {
        heldFirstPages += 1;
        return new Promise<Page>((resolve) => {
          if (heldFirstPages === 1) {
            releaseFirstPage = resolve;
          } else {
            releaseReplay = resolve;
          }
        });
      }
      if (cursor === null) {
        return Promise.resolve(page(["first"], "k1"));
      }
      if (cursor === "k1") {
        secondPageReads += 1;
        if (secondPageReads > 1) {
          return Promise.resolve(page(["second"], "k2"));
        }
        return new Promise<Page>((resolve) => {
          releaseSecondPage = resolve;
        });
      }
      if (cursor === "k2") {
        thirdPageReads += 1;
        if (thirdPageReads > 1) {
          return Promise.resolve(page(["third"], "k3"));
        }
        return new Promise<Page>((resolve) => {
          releaseThirdPage = resolve;
        });
      }
      return Promise.resolve(page(["fourth"]));
    });
    const walk = renderHook(
      () => {
        const query = usePagedListPages({
          queryScope: ["paged-list-scroll-test"],
          request: REQUEST,
          readPage,
          enabled: true,
        });
        const current = usePagedListWalk(query, rowId);
        usePagedListSurface({
          source: {
            ...current,
            queryIdentity: [REQUEST],
            restoreKey: null,
            loadingLabel: "Loading documents…",
            batchColumns: [],
          },
          scrollContainer: container,
        });
        return current;
      },
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    act(() => {
      container.scrollTop = 500;
      container.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() => expect(releaseSecondPage).toBeTypeOf("function"));
    container.scrollTop = 0;
    await act(async () => releaseSecondPage?.(page(["second"], "k2")));
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual(["first", "second"])
    );

    scrollHeight = 700;
    holdFirstPage = true;
    container.scrollTop = 550;
    act(() => {
      walk.result.current.refetch();
    });
    await waitFor(() => expect(releaseFirstPage).toBeTypeOf("function"));
    expect(readPage.mock.calls.some(([cursor]) => cursor === "k2")).toBe(false);
    act(() => {
      container.scrollTop = 600;
      container.dispatchEvent(new Event("scroll"));
    });
    await waitFor(() =>
      expect(readPage.mock.calls.some(([cursor]) => cursor === "k2")).toBe(true)
    );
    await waitFor(() => expect(releaseThirdPage).toBeTypeOf("function"));
    container.scrollTop = 0;
    await act(async () => releaseThirdPage?.(page(["third"], "k3")));
    await waitFor(() => expect(releaseReplay).toBeTypeOf("function"));

    container.scrollTop = 600;
    expect(readPage.mock.calls.some(([cursor]) => cursor === "k3")).toBe(false);
    act(() => container.dispatchEvent(new Event("scroll")));
    expect(readPage.mock.calls.some(([cursor]) => cursor === "k3")).toBe(false);

    container.scrollTop = 0;
    holdFirstPage = false;
    await act(async () => releaseReplay?.(page(["first-refreshed"], "k1")));
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId).slice(0, 3)).toEqual([
        "first-refreshed",
        "second",
        "third",
      ])
    );
    await act(async () => releaseFirstPage?.(page(["stale"], "k1")));
    expect(walk.result.current.rows[0]?.id).toBe("first-refreshed");
  });

  it("keeps earlier rows when a continuation fails and loads nothing more until a refetch", async () => {
    const readPage = vi.fn((cursor: string | null) =>
      cursor === null
        ? Promise.resolve(page(["a", "b"], "k1", { total: 4 }))
        : Promise.reject(new Error("page 2 failed"))
    );
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    act(() => walk.result.current.loadMore());

    await waitFor(() => expect(walk.result.current.isError).toBe(true));
    expect(walk.result.current.rows.map(rowId)).toEqual(["a", "b"]);
    expect(walk.result.current.total).toBe(4);
    expect(walk.result.current.hasMore).toBe(false);
    act(() => walk.result.current.loadMore());
    expect(readPage).toHaveBeenCalledTimes(2);
  });

  it("loads nothing past the last page", async () => {
    const readPage = vi.fn(async () => page(["a"]));
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    act(() => walk.result.current.loadMore());

    expect(walk.result.current.hasMore).toBe(false);
    expect(readPage).toHaveBeenCalledTimes(1);
  });

  it("starts a fresh walk when the request changes", async () => {
    const readPage = vi.fn(async () => page(["a"], "k1"));
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    walk.rerender({ request: { filter: "closed" } });

    await waitFor(() => expect(readPage).toHaveBeenCalledTimes(2));
    expect(readPage).toHaveBeenLastCalledWith(null);
  });

  it("session AC-005 keeps an interrupted replay on the request that started it", async () => {
    let releaseANext: ((value: Page) => void) | undefined;
    let holdARefetch = false;
    let aRefetchStarted = false;
    let bFirstPageReads = 0;
    const walk = renderHook(
      ({ request }: { request: { filter: string } }) => {
        const query = usePagedListPages({
          queryScope: ["paged-list-request-switch"],
          request,
          readPage: (cursor) => {
            if (request.filter === "b") {
              bFirstPageReads += 1;
              return Promise.resolve(page(["b-first"]));
            }
            if (cursor === "k1") {
              return new Promise<Page>((resolve) => {
                releaseANext = resolve;
              });
            }
            if (holdARefetch) {
              aRefetchStarted = true;
              return new Promise<Page>(() => undefined);
            }
            return Promise.resolve(page(["a-first"], "k1"));
          },
          enabled: true,
        });
        return usePagedListWalk(query, rowId);
      },
      { wrapper: createWrapper(), initialProps: { request: { filter: "a" } } }
    );
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    holdARefetch = true;
    act(() => {
      walk.result.current.refetch();
      return undefined;
    });
    await waitFor(() => expect(aRefetchStarted).toBe(true));
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(releaseANext).toBeTypeOf("function"));

    walk.rerender({ request: { filter: "b" } });
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual(["b-first"])
    );
    await act(async () => releaseANext?.(page(["a-second"])));
    await waitFor(() => expect(bFirstPageReads).toBe(1));
  });

  it("session AC-005 resumes an interrupted refetch after the prioritized page fails", async () => {
    let firstPageReads = 0;
    let holdRefetch = false;
    let heldRefetchStarted = false;
    const readPage = vi.fn((cursor: string | null) => {
      if (cursor === "k1") {
        return Promise.reject(new Error("next page failed"));
      }
      firstPageReads += 1;
      if (holdRefetch && firstPageReads === 2) {
        heldRefetchStarted = true;
        return new Promise<Page>(() => undefined);
      }
      return Promise.resolve(
        page([firstPageReads === 1 ? "first" : "first-refreshed"], "k1")
      );
    });
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    holdRefetch = true;
    act(() => {
      walk.result.current.refetch();
      return undefined;
    });
    await waitFor(() => expect(heldRefetchStarted).toBe(true));
    act(() => walk.result.current.loadMore());

    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual(["first-refreshed"])
    );
    expect(firstPageReads).toBe(3);
  });

  it("never serves one organization's rows, or its late page, to another", async () => {
    let finishLate: ((value: Page) => void) | undefined;
    const readPage = vi.fn((cursor: string | null) => {
      const org = auth.snapshot.orgId ?? "none";
      if (org === "org-a" && cursor !== null) {
        return new Promise<Page>((resolve) => {
          finishLate = resolve;
        });
      }
      return Promise.resolve({
        items: [{ id: `${org}-1`, org }],
        hasMore: org === "org-a",
        ...(org === "org-a" ? { nextCursor: "k1" } : {}),
      });
    });
    const walk = renderWalk(readPage);
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(readPage).toHaveBeenCalledTimes(2));

    auth.snapshot.orgId = "org-b";
    walk.rerender({ request: REQUEST });
    await waitFor(() =>
      expect(walk.result.current.rows.map(rowId)).toEqual(["org-b-1"])
    );
    await act(async () =>
      finishLate?.({ items: [{ id: "org-a-2", org: "org-a" }], hasMore: false })
    );

    expect(walk.result.current.rows.map(rowId)).toEqual(["org-b-1"]);
    expect(readPage).toHaveBeenLastCalledWith(null);
  });
});

describe("usePagedListLoadMore interruption ownership", () => {
  it("uses the live appended page count before the render callback commits", async () => {
    let releaseNextPage: (() => void) | undefined;
    let releaseReplay: (() => void) | undefined;
    let phase = {
      isFetchingNextPage: false,
      isRefetching: true,
      loadedPageCount: 1,
    };
    const fetchNextPage = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseNextPage = () => resolve({ isError: false });
        })
    );
    const refetch = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseReplay = () => resolve({ isError: false });
        })
    );
    const query = {
      continuationIdentity: "walk",
      currentFetch: () => phase,
      data: { pages: [{}] },
      fetchNextPage,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isPending: false,
      isRefetching: true,
      refetch,
    };
    const { result } = renderHook(() => usePagedListLoadMore(query));
    act(() => result.current());
    expect(fetchNextPage).toHaveBeenCalledOnce();

    phase = {
      isFetchingNextPage: false,
      isRefetching: false,
      loadedPageCount: 2,
    };
    await act(async () => releaseNextPage?.());
    expect(refetch).toHaveBeenCalledOnce();
    act(() => result.current());
    expect(fetchNextPage).toHaveBeenCalledOnce();

    await act(async () => releaseReplay?.());
  });

  it("does not replay an interrupted refetch after its owner unmounts", async () => {
    let releaseNextPage: (() => void) | undefined;
    const fetchNextPage = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseNextPage = () => resolve({ isError: false });
        })
    );
    const refetch = vi.fn(async () => ({ isError: false }));
    const query = {
      continuationIdentity: "walk",
      currentFetch: () => ({ isFetchingNextPage: false, isRefetching: true }),
      fetchNextPage,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isPending: false,
      isRefetching: true,
      refetch,
    };
    const { result, unmount } = renderHook(() => usePagedListLoadMore(query));
    act(() => result.current());
    expect(fetchNextPage).toHaveBeenCalledOnce();

    unmount();
    await act(async () => releaseNextPage?.());

    expect(refetch).not.toHaveBeenCalled();
  });

  it("scopes a held interruption to the walk identity", async () => {
    let releaseFirst: (() => void) | undefined;
    const firstNext = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseFirst = () => resolve({ isError: false });
        })
    );
    const secondNext = vi.fn(async () => ({ isError: false }));
    const first = {
      continuationIdentity: "first",
      currentFetch: () => ({ isFetchingNextPage: false, isRefetching: true }),
      fetchNextPage: firstNext,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isPending: false,
      isRefetching: true,
      refetch: vi.fn(async () => ({ isError: false })),
    };
    const { result, rerender } = renderHook(
      ({ query }) => usePagedListLoadMore(query),
      { initialProps: { query: first } }
    );
    act(() => result.current());
    expect(firstNext).toHaveBeenCalledOnce();

    rerender({
      query: {
        ...first,
        continuationIdentity: "second",
        fetchNextPage: secondNext,
      },
    });
    act(() => result.current());
    expect(secondNext).toHaveBeenCalledOnce();
    await act(async () => releaseFirst?.());
  });

  it("starts a later continuation while the restarted refetch is still pending", async () => {
    const releaseReplays: Array<() => void> = [];
    const fetchNextPage = vi.fn(async () => ({ isError: false }));
    const refetch = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseReplays.push(() => resolve({ isError: false }));
        })
    );
    const query = {
      continuationIdentity: "walk",
      currentFetch: () => ({ isFetchingNextPage: false, isRefetching: true }),
      fetchNextPage,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isPending: false,
      isRefetching: true,
      refetch,
    };
    const { result } = renderHook(() => usePagedListLoadMore(query));
    act(() => result.current());
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());
    act(() => result.current());
    await waitFor(() => expect(fetchNextPage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(refetch).toHaveBeenCalledTimes(2));

    await act(async () => {
      for (const release of releaseReplays) {
        release();
      }
      await Promise.resolve();
    });
  });

  it("does not preempt a replay after the walk ends or errors", async () => {
    let releaseReplay: (() => void) | undefined;
    const fetchNextPage = vi.fn(async () => ({ isError: false }));
    const refetch = vi.fn(
      () =>
        new Promise<{ isError: boolean }>((resolve) => {
          releaseReplay = () => resolve({ isError: false });
        })
    );
    const query = {
      continuationIdentity: "walk",
      currentFetch: () => ({ isFetchingNextPage: false, isRefetching: true }),
      fetchNextPage,
      hasNextPage: true,
      isError: false,
      isFetchingNextPage: false,
      isPending: false,
      isRefetching: true,
      refetch,
    };
    const { result, rerender } = renderHook(
      ({ currentQuery }) => usePagedListLoadMore(currentQuery),
      { initialProps: { currentQuery: query } }
    );
    act(() => result.current());
    await waitFor(() => expect(refetch).toHaveBeenCalledOnce());

    rerender({ currentQuery: { ...query, hasNextPage: false } });
    act(() => result.current());

    expect(fetchNextPage).toHaveBeenCalledOnce();
    expect(refetch).toHaveBeenCalledOnce();

    rerender({
      currentQuery: { ...query, hasNextPage: true, isError: true },
    });
    act(() => result.current());

    expect(fetchNextPage).toHaveBeenCalledOnce();
    expect(refetch).toHaveBeenCalledOnce();
    await act(async () => releaseReplay?.());
  });
});

describe("usePagedListPages continuation size (ISS-14526)", () => {
  const PAGE_SIZE = 2;

  it("reads a continuation at the rows asked, and a refetch re-reads each held page at its size even when its cursor moved", async () => {
    let version = 0;
    const reads: { cursor: string | null; limit: number | undefined }[] = [];
    const readPage = vi.fn((cursor: string | null, limit?: number) => {
      reads.push({ cursor, limit });
      const size = limit ?? 0;
      return Promise.resolve(
        page(
          Array.from({ length: size }, (_, index) => `${cursor}-${index}`),
          `v${version}-after-${reads.length}`,
          { pageInfo: { limit: size } }
        )
      );
    });
    const walk = renderHook(
      () =>
        usePagedListWalk(
          usePagedListPages({
            queryScope: ["paged-list-size-test"],
            request: REQUEST,
            pageSize: PAGE_SIZE,
            readPage,
            enabled: true,
          }),
          rowId
        ),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(walk.result.current.hasData).toBe(true));

    act(() => walk.result.current.loadMore({ rows: 5 }));
    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(2));
    act(() => walk.result.current.loadMore());
    await waitFor(() => expect(walk.result.current.loadedVersion).toBe(3));
    expect(reads.map((read) => read.limit)).toEqual([PAGE_SIZE, 5, PAGE_SIZE]);

    version = 1;
    reads.length = 0;
    await act(async () => {
      await walk.result.current.refetch();
    });
    expect(reads.map((read) => read.limit)).toEqual([PAGE_SIZE, 5, PAGE_SIZE]);
  });
});
