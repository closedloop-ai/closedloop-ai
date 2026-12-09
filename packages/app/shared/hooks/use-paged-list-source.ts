"use client";

import {
  type InfiniteData,
  type QueryStatus,
  type UseInfiniteQueryOptions,
  type UseInfiniteQueryResult,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { ApiError } from "../api/api-error";
import { useApiAdapterOptional } from "../api/provider";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import { continuousScrollPageLimit } from "../lib/list-near-end";
import {
  type PagedListLoadRequest,
  type PagedListPage,
  type PagedListWalk,
  pagedListNextCursor,
  uniqueRowsInServerOrder,
} from "../lib/paged-list-source";

type PagedListIdentity = {
  deploymentId: string | null;
  orgId: string | null;
  userId: string | null;
};

export function usePagedListIdentity(): PagedListIdentity {
  const { orgId, userId } = useOptionalAuthSnapshot();
  const deploymentId = useApiAdapterOptional()?.deploymentId ?? null;
  return useMemo(
    () => ({ deploymentId, orgId, userId }),
    [deploymentId, orgId, userId]
  );
}

export function usePagedListPages<Page extends PagedListPage<unknown>>({
  queryScope,
  request,
  readPage,
  pageSize,
  enabled,
  refetchInterval,
  refetchIntervalInBackground,
}: {
  queryScope: readonly unknown[];
  request: unknown;
  readPage: (cursor: string | null, limit?: number) => Promise<Page>;
  pageSize?: number;
  enabled: boolean;
  refetchInterval?: (walk: {
    data: InfiniteData<Page, string | null> | undefined;
    status: QueryStatus;
  }) => number | false;
  refetchIntervalInBackground?: boolean;
}): UseInfiniteQueryResult<InfiniteData<Page, string | null>> & {
  currentFetch: () => PagedListFetchPhase | undefined;
  continuationIdentity: string;
  requestNextRows: (rows: number | undefined) => void;
} {
  const identity = usePagedListIdentity();
  const queryClient = useQueryClient();
  const nextRows = useRef<number | undefined>(undefined);
  const refetchedPages = useRef(0);
  const queryKey = [...queryScope, identity, request];
  const queryKeyRef = useRef(queryKey);
  const initialPageParam: string | null = null;
  queryKeyRef.current = queryKey;
  const poll: Pick<
    UseInfiniteQueryOptions<
      Page,
      Error,
      InfiniteData<Page, string | null>,
      readonly unknown[],
      string | null
    >,
    "refetchInterval" | "refetchIntervalInBackground"
  > = {};
  if (refetchInterval) {
    poll.refetchInterval = (query) =>
      refetchInterval({ data: query.state.data, status: query.state.status });
  }
  if (refetchIntervalInBackground !== undefined) {
    poll.refetchIntervalInBackground = refetchIntervalInBackground;
  }
  const query: UseInfiniteQueryResult<InfiniteData<Page, string | null>> =
    useInfiniteQuery<
      Page,
      Error,
      InfiniteData<Page, string | null>,
      readonly unknown[],
      string | null
    >({
      queryKey,
      queryFn: ({ pageParam, client, queryKey: key }) => {
        if (pageSize === undefined) {
          return readPage(pageParam);
        }
        const state =
          client.getQueryState<InfiniteData<Page, string | null>>(key);
        if (pageParam === null) {
          refetchedPages.current = 0;
          return readPage(pageParam, continuousScrollPageLimit(pageSize, 0));
        }
        if (state?.fetchMeta?.fetchMore?.direction === "forward") {
          const rows = nextRows.current;
          nextRows.current = undefined;
          return readPage(pageParam, continuousScrollPageLimit(pageSize, rows));
        }
        refetchedPages.current += 1;
        const held =
          state?.data?.pages[refetchedPages.current]?.pageInfo?.limit;
        return readPage(
          pageParam,
          held ?? continuousScrollPageLimit(pageSize, 0)
        );
      },
      initialPageParam,
      getNextPageParam: pagedListNextCursor,
      enabled,
      ...poll,
    });
  const requestNextRows = useCallback((rows: number | undefined) => {
    nextRows.current = rows;
  }, []);
  const currentFetch = useCallback(() => {
    const state = queryClient.getQueryState<InfiniteData<Page, string | null>>(
      queryKeyRef.current
    );
    if (!state) {
      return undefined;
    }
    const fetching = state.fetchStatus === "fetching";
    const isFetchingNextPage =
      fetching && state.fetchMeta?.fetchMore?.direction === "forward";
    return {
      isFetchingNextPage,
      isRefetching: fetching && state.data !== undefined && !isFetchingNextPage,
      loadedPageCount: state.data?.pages.length,
    };
  }, [queryClient]);
  return {
    ...query,
    currentFetch,
    continuationIdentity: JSON.stringify(queryKey),
    requestNextRows,
  };
}

type WalkQuery = {
  data?: { pages: readonly unknown[] };
  fetchNextPage: (options: {
    cancelRefetch: boolean;
  }) => Promise<{ isError: boolean }>;
  hasNextPage: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isPending: boolean;
  isRefetching: boolean;
  refetch: () => Promise<unknown>;
  currentFetch?: () => PagedListFetchPhase | undefined;
  continuationIdentity?: string;
  requestNextRows?: (rows: number | undefined) => void;
};

export function usePagedListLoadMore(
  query: WalkQuery
): (request?: PagedListLoadRequest) => void {
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isError,
    isFetchingNextPage,
    isRefetching,
    isPending,
    refetch,
    currentFetch,
    continuationIdentity = null,
    requestNextRows,
  } = query;
  const interruptedRefetch = useRef<PagedListInterruption | null>(null);
  const activeIdentityRef = useRef(continuationIdentity);
  activeIdentityRef.current = continuationIdentity;
  useEffect(() => {
    if (
      isPending ||
      interruptedRefetch.current?.identity !== continuationIdentity
    ) {
      interruptedRefetch.current = null;
    }
  }, [continuationIdentity, isPending]);
  useEffect(
    () => () => {
      interruptedRefetch.current = null;
    },
    []
  );
  const replayInterruptedRefetch = useCallback(
    (interruption: PagedListInterruption) => {
      const liveFetch = currentFetch?.();
      const loadedPageCount = liveFetch?.loadedPageCount ?? data?.pages.length;
      if (
        interruptedRefetch.current !== interruption ||
        activeIdentityRef.current !== interruption.identity ||
        interruption.replayStarted ||
        (interruption.initialPageCount !== undefined &&
          !isError &&
          (loadedPageCount ?? 0) <= interruption.initialPageCount)
      ) {
        return;
      }
      interruption.replayStarted = true;
      refetch()
        .finally(() => {
          if (interruptedRefetch.current === interruption) {
            interruptedRefetch.current = null;
          }
        })
        .catch(() => undefined);
    },
    [currentFetch, data?.pages.length, isError, refetch]
  );
  const startPrioritizedContinuation = useCallback(
    (initialPageCount: number | undefined, rows: number | undefined) => {
      requestNextRows?.(rows);
      const nextPage = fetchNextPage({ cancelRefetch: true });
      const interruption: PagedListInterruption = {
        identity: continuationIdentity,
        initialPageCount,
        replayStarted: false,
      };
      interruptedRefetch.current = interruption;
      nextPage
        .finally(() => replayInterruptedRefetch(interruption))
        .catch(() => undefined);
    },
    [
      continuationIdentity,
      fetchNextPage,
      replayInterruptedRefetch,
      requestNextRows,
    ]
  );
  useEffect(() => {
    const interruption = interruptedRefetch.current;
    if (interruption) {
      replayInterruptedRefetch(interruption);
    }
  }, [replayInterruptedRefetch]);
  return useCallback(
    (request?: PagedListLoadRequest) => {
      const rows = request?.rows;
      if (interruptedRefetch.current?.identity !== continuationIdentity) {
        interruptedRefetch.current = null;
      }
      const liveFetch = currentFetch?.();
      const loadedPageCount = liveFetch?.loadedPageCount ?? data?.pages.length;
      const interruption = interruptedRefetch.current;
      if (!hasNextPage || isError) {
        return;
      }
      if (
        shouldPrioritizeInterruptedRefetch(
          interruption,
          liveFetch,
          loadedPageCount,
          isRefetching,
          isFetchingNextPage
        )
      ) {
        startPrioritizedContinuation(loadedPageCount, rows);
        return;
      }
      if (
        shouldClearInterruptedRefetch(
          interruption,
          liveFetch,
          loadedPageCount,
          isError,
          isFetchingNextPage,
          isRefetching
        )
      ) {
        interruptedRefetch.current = null;
      }
      if (
        (liveFetch?.isFetchingNextPage ?? isFetchingNextPage) ||
        interruptedRefetch.current
      ) {
        return;
      }
      if (liveFetch?.isRefetching ?? isRefetching) {
        startPrioritizedContinuation(loadedPageCount, rows);
        return;
      }
      requestNextRows?.(rows);
      fetchNextPage({ cancelRefetch: false }).catch(() => undefined);
    },
    [
      fetchNextPage,
      requestNextRows,
      currentFetch,
      data?.pages.length,
      continuationIdentity,
      hasNextPage,
      isError,
      isFetchingNextPage,
      isRefetching,
      startPrioritizedContinuation,
    ]
  );
}

export function usePagedListWalk<Row>(
  query: UseInfiniteQueryResult<
    InfiniteData<PagedListPage<Row>, string | null>
  >,
  rowId: (row: Row) => string
): PagedListWalk<Row> {
  const loadMore = usePagedListLoadMore(query);
  const pages = query.data?.pages;
  const rows = useMemo(
    () => uniqueRowsInServerOrder(pages ?? [], rowId),
    [pages, rowId]
  );
  return {
    rows,
    total: pages?.[0]?.total ?? null,
    hasData: query.data !== undefined,
    hasMore: Boolean(query.hasNextPage && !query.isError),
    loadedVersion: pages?.length ?? 0,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isFetchingNextPage: query.isFetchingNextPage,
    isError: query.isError,
    loadMore,
    refetch: query.refetch,
  };
}

type PagedListFetchPhase = {
  isFetchingNextPage: boolean;
  isRefetching: boolean;
  loadedPageCount?: number;
};

type PagedListInterruption = {
  identity: string | null;
  initialPageCount: number | undefined;
  replayStarted: boolean;
};

function shouldPrioritizeInterruptedRefetch(
  interruption: PagedListInterruption | null,
  liveFetch: PagedListFetchPhase | undefined,
  loadedPageCount: number | undefined,
  isRefetching: boolean,
  isFetchingNextPage: boolean
): boolean {
  return Boolean(
    interruption &&
      (liveFetch?.isRefetching ?? isRefetching) &&
      !(liveFetch?.isFetchingNextPage ?? isFetchingNextPage) &&
      (interruption.replayStarted ||
        (interruption.initialPageCount !== undefined &&
          (loadedPageCount ?? 0) <= interruption.initialPageCount))
  );
}

function shouldClearInterruptedRefetch(
  interruption: PagedListInterruption | null,
  liveFetch: PagedListFetchPhase | undefined,
  loadedPageCount: number | undefined,
  isError: boolean,
  isFetchingNextPage: boolean,
  isRefetching: boolean
): boolean {
  return Boolean(
    interruption &&
      !interruption.replayStarted &&
      interruption.initialPageCount !== undefined &&
      (loadedPageCount ?? 0) <= interruption.initialPageCount &&
      !isError &&
      !(liveFetch?.isFetchingNextPage ?? isFetchingNextPage) &&
      !(liveFetch?.isRefetching ?? isRefetching)
  );
}

/**
 * Continue a walk whose next page failed. A cursor the server refused with
 * `rejectedStatus` cannot succeed again, so the walk replays from its first
 * page while the loaded rows stay visible; any other failure retries that page.
 */
export function continueAfterFailedPage(
  walk: Pick<
    UseInfiniteQueryResult<unknown, unknown>,
    "error" | "fetchNextPage" | "refetch"
  >,
  rejectedStatus: number
): void {
  if (walk.error instanceof ApiError && walk.error.status === rejectedStatus) {
    walk.refetch({ cancelRefetch: false });
    return;
  }
  walk.fetchNextPage({ cancelRefetch: false });
}
