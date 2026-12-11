"use client";

import type {
  BranchAnalytics,
  BranchesPageData,
  BranchListResponse,
  BranchPageDetail,
  BranchPrCommentsResponse,
  BranchRow,
} from "@repo/api/src/types/branch";
import type {
  BranchSelectedPullRequestIdentity,
  BranchSelectedPullRequestQuery,
} from "@repo/api/src/types/branch-associated-pull-request";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import type { BranchTraceResult } from "@repo/api/src/types/branch-trace";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag";
import { useFeatureFlagGateOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  continueAfterFailedPage,
  usePagedListLoadMore,
} from "@repo/app/shared/hooks/use-paged-list-source";
import {
  type PagedListSource,
  uniqueRowsInServerOrder,
} from "@repo/app/shared/lib/paged-list-source";
import {
  type NetworkMode,
  type QueryFunctionContext,
  type UseQueryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { useMemo } from "react";
import type {
  BranchesDataSource,
  BranchQueryFilters,
} from "../data-source/branches-data-source";
import {
  useBranchesDataSource,
  useBranchesQueryContext,
} from "../data-source/provider";
import { analyticsFilters } from "../data-source/server-page-data";
import {
  branchContinuationPages,
  readBranchOffsetPage,
} from "../lib/branch-continuation-pages";
import { BRANCHES_LIST_LOADING_LABEL } from "../lib/branches-list-loading-labels";
import { readCommentsFromLoadedDetail } from "./branch-comments-from-loaded-detail";
import {
  BRANCH_DETAIL_FRESHNESS_MS,
  branchDetailQueryPolicy,
} from "./branch-detail-query-policy";
import {
  type BranchesQueryIdentity,
  branchQueryCacheScope,
  branchRowQueryKeys,
} from "./branch-query-keys";
import { useServedStatusOrdering } from "./served-status-ordering";
import { useBranchDetailRefreshFollowUp } from "./use-branch-detail-refresh-follow-up";

export type { BranchQueryFilters } from "../data-source/branches-data-source";
export type { BranchesQueryIdentity } from "./branch-query-keys";

export type BranchesPageDataQuery = {
  data?: BranchesPageData;
  continuation?: PagedListSource<BranchRow>;

  servedStatusOrdering?: string | null;
  isPending: boolean;
  isError: boolean;

  error: unknown;
  isSuccess: boolean;
  isPlaceholderData: boolean;

  isFetching: boolean;
  refetch: () => Promise<unknown>;

  cancel: () => void;
  analyticsPending: boolean;
  analyticsError: boolean;
  analyticsQuery: {
    data?: BranchAnalytics;
    isPending: boolean;
    isError: boolean;
  };
  refetchAnalytics: () => Promise<unknown>;
};

export const branchesKeys = {
  all: branchRowQueryKeys.all,
  lists: () => branchRowQueryKeys.lists,
  list: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: BranchesQueryIdentity
  ) =>
    [
      ...branchesKeys.lists(),
      scope,
      branchQueryCacheScope(identity),
      filters,
    ] as const,
  details: () => branchRowQueryKeys.details,
  detail: (
    scope: string,
    id: string,
    identity?: BranchesQueryIdentity,
    selection?: BranchSelectedPullRequestQuery
  ) =>
    [
      ...branchesKeys.details(),
      scope,
      branchQueryCacheScope(identity),
      id,
      selectedPullRequestKey(selection),
    ] as const,
  commentsRoot: () => [...branchesKeys.all, "comments"] as const,
  comments: (
    scope: string,
    id: string,
    identity?: BranchesQueryIdentity,
    selection?: BranchSelectedPullRequestQuery
  ) =>
    [
      ...branchesKeys.commentsRoot(),
      scope,
      branchQueryCacheScope(identity),
      id,
      selectedPullRequestKey(selection),
    ] as const,
  traces: () => [...branchesKeys.all, "trace"] as const,
  trace: (scope: string, id: string, identity?: BranchesQueryIdentity) =>
    [
      ...branchesKeys.traces(),
      scope,
      branchQueryCacheScope(identity),
      id,
    ] as const,
  usages: () => [...branchesKeys.all, "usage"] as const,
  usage: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: BranchesQueryIdentity
  ) =>
    [
      ...branchesKeys.usages(),
      scope,
      branchQueryCacheScope(identity),
      filters,
    ] as const,
  analyticsRoot: () => [...branchesKeys.all, "analytics"] as const,
  analytics: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: BranchesQueryIdentity
  ) =>
    [
      ...branchesKeys.analyticsRoot(),
      scope,
      branchQueryCacheScope(identity),
      filters,
    ] as const,
  listStatusOrdering: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: BranchesQueryIdentity
  ) =>
    [
      ...branchesKeys.all,
      "list-status-ordering",
      scope,
      branchQueryCacheScope(identity),
      filters,
    ] as const,
};

export function useBranchesPageData(
  filters: BranchQueryFilters = {},
  options?: Omit<UseQueryOptions<BranchesPageData>, "queryKey" | "queryFn">,
  identity?: BranchesQueryIdentity
): BranchesPageDataQuery {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);
  const enabled = options?.enabled !== false;
  const serverPageRead = filters.pageMode === BranchListPageMode.Server;
  const orderingKey = JSON.stringify(
    branchesKeys.listStatusOrdering(
      dataSource.scope,
      filters,
      queryContext.queryIdentity
    )
  );
  const servedOrdering = useServedStatusOrdering(
    enabled && serverPageRead ? dataSource : null,
    orderingKey
  );
  const orderingReady =
    !serverPageRead ||
    dataSource.listStatusOrdering === undefined ||
    servedOrdering.status === "ready";

  const servedStatusOrdering =
    serverPageRead && servedOrdering.status === "ready"
      ? servedOrdering.statusOrdering
      : null;
  const { list, listQuery, listFailed, continuation, cancel } =
    useBranchesListRead({
      dataSource,
      enabled: enabled && orderingReady,
      filters,
      options,
      queryContext,
      servedStatusOrdering,
    });
  const currentList = listQuery.isPlaceholderData ? undefined : list;
  const analyticsQueryFilters = branchPageAnalyticsFilters({
    filters,
    list: currentList,
    serverPageRead,
  });
  const analyticsKey = branchesKeys.analytics(
    dataSource.scope,
    analyticsQueryFilters,
    queryContext.queryIdentity
  );
  const analyticsQuery = useQuery<BranchAnalytics>(
    {
      queryKey: analyticsKey,
      queryFn: () => dataSource.analytics(analyticsQueryFilters),
      ...commonQueryOptions(options, queryContext.queryPolicy),
      enabled,
      refetchInterval: pollIntervalFor(
        dataSource,
        BRANCHES_LIST_REFETCH_INTERVAL_MS
      ),
      placeholderData: undefined,
    },
    queryContext.queryClient
  );
  const data = splitBranchesPageData(
    list,
    analyticsQuery.data,
    analyticsQuery.isError
  );
  return {
    data,
    continuation,
    servedStatusOrdering,
    isPending: listQuery.isPending,
    isError: listFailed,
    error: listFailed ? listQuery.error : null,
    isSuccess: listQuery.isSuccess,
    isFetching: listQuery.isFetching || analyticsQuery.isFetching,
    isPlaceholderData: listQuery.isPlaceholderData,
    refetch: async () => listQuery.refetch({ cancelRefetch: false }),
    cancel,
    analyticsPending: enabled && analyticsQuery.isPending,
    analyticsError: analyticsQuery.isError,
    analyticsQuery,
    refetchAnalytics: () => analyticsQuery.refetch(),
  };
}

function useBranchesListRead({
  dataSource,
  enabled,
  filters,
  options,
  queryContext,
  servedStatusOrdering,
}: {
  dataSource: BranchesDataSource;
  enabled: boolean;
  filters: BranchQueryFilters;
  options:
    | Omit<UseQueryOptions<BranchesPageData>, "queryKey" | "queryFn">
    | undefined;
  queryContext: ReturnType<typeof useBranchesQueryContext>;
  servedStatusOrdering: string | null;
}) {
  const listQueryKey = servedStatusOrdering
    ? ([
        ...branchesKeys.list(
          dataSource.scope,
          filters,
          queryContext.queryIdentity
        ),
        { servedStatusOrdering },
      ] as const)
    : branchesKeys.list(dataSource.scope, filters, queryContext.queryIdentity);
  const scrollGate = useFeatureFlagGateOptional(
    CONTINUOUS_SCROLL_LISTS_FLAG_KEY
  );
  const serverPage = filters.pageMode === BranchListPageMode.Server;
  const canUseContinuation = serverPage && scrollGate.enabled;
  const readReady = enabled && (!serverPage || scrollGate.isReady);
  const rootFilters = { ...filters, offset: 0 };
  const walkKey = [
    ...branchesKeys.list(
      dataSource.scope,
      rootFilters,
      queryContext.queryIdentity
    ),
    { servedStatusOrdering },
    "continuation",
  ];
  const walk = useInfiniteQuery(
    {
      queryKey: canUseContinuation
        ? walkKey
        : [...branchRowQueryKeys.all, "inactive-continuation"],
      queryFn: ({
        pageParam,
      }: QueryFunctionContext<readonly unknown[], string | undefined>) =>
        readBranchOffsetPage(dataSource, {
          ...rootFilters,
          ...(pageParam && { offsetCursor: pageParam }),
        }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.pageInfo?.continuation?.nextCursor,
      ...commonQueryOptions(options, queryContext.queryPolicy),
      enabled: readReady && canUseContinuation,
      refetchInterval: (query) =>
        query.state.data?.pages[0]?.pageInfo?.continuation
          ? pollIntervalFor(dataSource, BRANCHES_LIST_REFETCH_INTERVAL_MS)
          : false,
    },
    queryContext.queryClient
  );
  const firstWalkPage = walk.data?.pages[0];
  // Installed Desktop may still talk to an API that serves only offset pages.
  const useNumberedPage =
    !canUseContinuation ||
    (firstWalkPage !== undefined &&
      firstWalkPage.pageInfo?.continuation === undefined);
  const loadMore = usePagedListLoadMore(walk);
  const walkedList = useMemo(
    () => mergeBranchWalk(walk.data?.pages),
    [walk.data]
  );
  const numbered = useQuery<BranchListResponse>(
    {
      queryKey: listQueryKey,
      queryFn: () => dataSource.list(filters),
      enabled: readReady && useNumberedPage,
      ...commonQueryOptions(options, queryContext.queryPolicy),
      refetchInterval: pollIntervalFor(
        dataSource,
        BRANCHES_LIST_REFETCH_INTERVAL_MS
      ),
      placeholderData: identitySafeListPlaceholder(
        options?.placeholderData,
        listQueryKey
      ),
    },
    queryContext.queryClient
  );
  const listQuery = useNumberedPage ? numbered : walk;
  const list = useNumberedPage ? numbered.data : walkedList;
  const listFailed =
    listQuery.isError && (useNumberedPage || list === undefined);
  const continuation: PagedListSource<BranchRow> | undefined =
    !useNumberedPage && firstWalkPage?.pageInfo?.continuation && list
      ? {
          rows: list.items,
          total: list.total,
          hasData: true,
          hasMore: walk.hasNextPage && !walk.isError,
          loadedVersion: walk.data?.pages.length ?? 0,
          isLoading: walk.isLoading,
          isFetching: walk.isFetching,
          isFetchingNextPage: walk.isFetchingNextPage,
          isError: walk.isError,
          loadMore,
          // A rejected cursor (400, for example after a key rotation) restarts
          // the walk from page 1 rather than resending the same cursor.
          refetch: walk.isFetchNextPageError
            ? () => continueAfterFailedPage(walk, 400)
            : walk.refetch,
          queryIdentity: walkKey,
          restoreKey: null,
          loadingLabel: BRANCHES_LIST_LOADING_LABEL,
          batchColumns: [],
        }
      : undefined;
  return {
    list,
    listQuery,
    listFailed,
    continuation,
    cancel: () => {
      queryContext.queryClient
        .cancelQueries({ queryKey: useNumberedPage ? listQueryKey : walkKey })
        .catch(() => undefined);
    },
  };
}

/** Retain first-page totals and facets while appending unique rows in server order. */
function mergeBranchWalk(
  pages: readonly BranchListResponse[] | undefined
): BranchListResponse | undefined {
  const first = pages?.[0];
  const last = pages?.at(-1);
  if (!(first && last && pages)) {
    return undefined;
  }
  return {
    ...first,
    hasMore: last.pageInfo?.continuation?.nextCursor !== undefined,
    items: uniqueRowsInServerOrder(
      branchContinuationPages(pages),
      (row) => row.id
    ),
  };
}

function splitBranchesPageData(
  list: BranchListResponse | undefined,
  analytics: BranchAnalytics | undefined,
  analyticsIsError: boolean
): BranchesPageData | undefined {
  if (!list) {
    return undefined;
  }

  return {
    list,
    ...(analytics ? { analytics } : {}),
    ...(analyticsIsError ? { analyticsError: true } : {}),
  };
}

function branchPageAnalyticsFilters({
  filters,
  list,
  serverPageRead,
}: {
  filters: BranchQueryFilters;
  list: BranchListResponse | undefined;
  serverPageRead: boolean;
}): BranchQueryFilters {
  if (serverPageRead && list && !list.pageInfo) {
    return legacyServerPageAnalyticsFilters(filters);
  }
  return analyticsFilters(filters);
}

function legacyServerPageAnalyticsFilters(
  filters: BranchQueryFilters
): BranchQueryFilters {
  return {
    ...(filters.startDate ? { startDate: filters.startDate } : {}),
    ...(filters.endDate ? { endDate: filters.endDate } : {}),
  };
}

type SafeQueryOptions = {
  networkMode?: NetworkMode;
  refetchOnReconnect?: boolean;
  refetchOnWindowFocus?: boolean;
  refetchOnMount?: boolean | "always";
  staleTime?: number;
  gcTime?: number;
  retry?: boolean | number;
};

export function commonQueryOptions(
  options:
    | Omit<UseQueryOptions<BranchesPageData>, "queryKey" | "queryFn">
    | undefined,
  policy:
    | {
        networkMode?: NetworkMode;
        refetchOnReconnect?: boolean;
        refetchOnWindowFocus?: boolean;
        staleTime?: number;
      }
    | undefined
): SafeQueryOptions {
  const networkMode = policy?.networkMode;
  const refetchOnReconnect =
    typeof options?.refetchOnReconnect === "boolean"
      ? options.refetchOnReconnect
      : policy?.refetchOnReconnect;
  const refetchOnWindowFocus =
    typeof options?.refetchOnWindowFocus === "boolean"
      ? options.refetchOnWindowFocus
      : policy?.refetchOnWindowFocus;
  const refetchOnMount =
    options?.refetchOnMount === "always" ||
    typeof options?.refetchOnMount === "boolean"
      ? options.refetchOnMount
      : undefined;
  const staleTime =
    typeof options?.staleTime === "number"
      ? options.staleTime
      : policy?.staleTime;
  const gcTime =
    typeof options?.gcTime === "number" ? options.gcTime : undefined;
  const retry =
    typeof options?.retry === "boolean" || typeof options?.retry === "number"
      ? options.retry
      : undefined;

  return {
    ...(networkMode === undefined ? {} : { networkMode }),
    ...(refetchOnReconnect === undefined ? {} : { refetchOnReconnect }),
    ...(refetchOnWindowFocus === undefined ? {} : { refetchOnWindowFocus }),
    ...(refetchOnMount === undefined ? {} : { refetchOnMount }),
    ...(staleTime === undefined ? {} : { staleTime }),
    ...(gcTime === undefined ? {} : { gcTime }),
    ...(retry === undefined ? {} : { retry }),
  };
}

export function useBranchDetail(
  id: string,
  options?: Omit<UseQueryOptions<BranchPageDetail>, "queryKey" | "queryFn">,
  identity?: BranchesQueryIdentity,
  selection?: BranchSelectedPullRequestQuery
) {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);
  const queryKey = branchesKeys.detail(
    dataSource.scope,
    id,
    queryContext.queryIdentity,
    selection
  );

  const detail = useQuery(
    {
      ...queryContext.queryPolicy,
      ...branchDetailQueryPolicy,
      queryKey,
      queryFn: () =>
        selection ? dataSource.detail(id, selection) : dataSource.detail(id),
      enabled: Boolean(id),
      refetchInterval: pollIntervalFor(dataSource, BRANCH_DETAIL_FRESHNESS_MS),
      ...options,
    },
    queryContext.queryClient
  );
  useBranchDetailRefreshFollowUp(
    detail.data?.pullRequestRefreshPending === true,
    JSON.stringify(queryKey),
    detail.dataUpdatedAt,
    detail.refetch
  );
  return detail;
}

export function useBranchComments(
  id: string,
  options?: Omit<
    UseQueryOptions<BranchPrCommentsResponse>,
    "queryKey" | "queryFn"
  >,
  identity?: BranchesQueryIdentity,
  selection?: BranchSelectedPullRequestQuery
) {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);

  return useQuery(
    {
      ...queryContext.queryPolicy,
      queryKey: branchesKeys.comments(
        dataSource.scope,
        id,
        queryContext.queryIdentity,
        selection
      ),
      staleTime: BRANCH_DETAIL_FRESHNESS_MS,
      refetchOnWindowFocus: false,
      queryFn: () =>
        readCommentsFromLoadedDetail({
          queryClient: queryContext.queryClient,
          dataSource,
          detailKey: selection
            ? selectedPullRequestDetailKey(
                dataSource.scope,
                id,
                queryContext.queryIdentity,
                selection
              )
            : branchesKeys.detail(
                dataSource.scope,
                id,
                queryContext.queryIdentity
              ),
          id,
          selection,
        }) ??
        (selection
          ? dataSource.comments(id, selection)
          : dataSource.comments(id)),
      enabled: Boolean(id),
      ...options,
    },
    queryContext.queryClient
  );
}

export function useBranchTrace(
  id: string,
  options?: Omit<UseQueryOptions<BranchTraceResult>, "queryKey" | "queryFn">,
  identity?: BranchesQueryIdentity
) {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);

  return useQuery(
    {
      ...queryContext.queryPolicy,
      queryKey: branchesKeys.trace(
        dataSource.scope,
        id,
        queryContext.queryIdentity
      ),
      queryFn: ({ signal }) => dataSource.trace(id, { signal }),
      enabled: Boolean(id),
      ...options,
    },
    queryContext.queryClient
  );
}

export function useBranchUsage(
  filters: BranchQueryFilters = {},
  options?: Omit<UseQueryOptions<BranchUsageSummary>, "queryKey" | "queryFn">,
  identity?: BranchesQueryIdentity
) {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);

  return useQuery(
    {
      ...queryContext.queryPolicy,
      queryKey: branchesKeys.usage(
        dataSource.scope,
        filters,
        queryContext.queryIdentity
      ),
      queryFn: () => dataSource.usage(filters),
      ...options,
    },
    queryContext.queryClient
  );
}

export function useBranchAnalytics(
  filters: BranchQueryFilters = {},
  options?: Omit<UseQueryOptions<BranchAnalytics>, "queryKey" | "queryFn">,
  identity?: BranchesQueryIdentity
) {
  const dataSource = useBranchesDataSource();
  const queryContext = useBranchesQueryContext(identity);

  return useQuery(
    {
      ...queryContext.queryPolicy,
      queryKey: branchesKeys.analytics(
        dataSource.scope,
        filters,
        queryContext.queryIdentity
      ),
      queryFn: () => dataSource.analytics(filters),
      ...options,
    },
    queryContext.queryClient
  );
}

function selectedPullRequestKey(selection?: BranchSelectedPullRequestQuery) {
  if (
    selection?.repositoryFullName === undefined ||
    selection.pullRequestNumber === undefined
  ) {
    return null;
  }
  return {
    repositoryFullName: selection.repositoryFullName,
    pullRequestNumber: selection.pullRequestNumber,
  };
}

function identitySafeListPlaceholder(
  placeholderData: UseQueryOptions<BranchesPageData>["placeholderData"],
  queryKey: readonly unknown[]
): UseQueryOptions<BranchListResponse>["placeholderData"] {
  if (placeholderData === undefined) {
    return undefined;
  }
  return (previousData, previousQuery) => {
    if (
      !(
        previousQuery &&
        hasSameBranchQueryOwner(previousQuery.queryKey, queryKey)
      )
    ) {
      return undefined;
    }
    return previousData;
  };
}

function hasSameBranchQueryOwner(
  previousQueryKey: readonly unknown[],
  queryKey: readonly unknown[]
): boolean {
  return (
    previousQueryKey[0] === queryKey[0] &&
    previousQueryKey[1] === queryKey[1] &&
    previousQueryKey[2] === queryKey[2] &&
    previousQueryKey[3] === queryKey[3]
  );
}

export const BRANCHES_LIST_REFETCH_INTERVAL_MS = 120_000;
export const BRANCH_DETAIL_REFETCH_INTERVAL_MS = 60_000;

export function pollIntervalFor(
  dataSource: BranchesDataSource,
  intervalMs: number
): number | false {
  return dataSource.subscribe ? false : intervalMs;
}

export function selectedPullRequestDetailKey(
  scope: string,
  id: string,
  identity: BranchesQueryIdentity | undefined,
  selection:
    | BranchSelectedPullRequestIdentity
    | BranchSelectedPullRequestQuery
    | null
) {
  return [
    ...branchesKeys.detail(scope, id, identity).slice(0, -1),
    "selected-pull-request",
    selection,
  ] as const;
}
