"use client";

import type {
  BranchListResponse,
  BranchQueryFilters,
} from "@repo/api/src/types/branch";
import type { BranchListGrouping } from "@repo/api/src/types/branch-list-contract";
import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { usePagedListGroupCollection } from "@repo/app/shared/hooks/use-paged-list-group-collection";
import {
  continueAfterFailedPage,
  usePagedListLoadMore,
} from "@repo/app/shared/hooks/use-paged-list-source";
import type { PagedListGroupedContinuation } from "@repo/app/shared/hooks/use-paged-list-surface";
import {
  type PagedListGroupReaderProps,
  uniqueRowsInServerOrder,
} from "@repo/app/shared/lib/paged-list-source";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  type QueryFunctionContext,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo } from "react";
import type { BranchesDataSource } from "../data-source/branches-data-source";
import {
  useBranchesDataSourceOptional,
  useBranchesQueryContext,
} from "../data-source/provider";
import { resolveBranchCohortEvaluationNow } from "../lib/branch-cohort-transparency";
import {
  branchContinuationPages,
  branchPageHasUnservedRows,
  readBranchOffsetPage,
} from "../lib/branch-continuation-pages";
import type { BranchRow } from "../lib/branch-row";
import { adaptBranchRows } from "../lib/branch-row-adapter";
import {
  type BranchServerCellKeys,
  branchServerBandHeaders,
} from "../lib/branch-server-group-bands";
import {
  branchGroupCellFilters,
  branchGroupPopulationFilters,
  branchServerGrouping,
} from "../lib/branch-server-grouping";
import { branchQueryCacheScope, branchRowQueryKeys } from "./branch-query-keys";
import {
  BRANCHES_LIST_REFETCH_INTERVAL_MS,
  commonQueryOptions,
  pollIntervalFor,
} from "./use-branches";

export type BranchesServerGroups = {
  grouping: BranchListGrouping;

  headers: readonly ListGroupHeader[];

  rows: BranchRow[];
  cellRowIds: Readonly<Record<string, readonly string[]>>;
  continuation: PagedListGroupedContinuation | undefined;
  loadingCellIds?: ReadonlySet<string>;

  total: number;

  isError: boolean;

  refetch: () => void;
  /** Recovers a failed continuous read while preserving already loaded rows. */
  retryAppend?: () => void;

  sources: ReactNode;
};

export type BranchesServerGroupsRead = {
  serverGroups: BranchesServerGroups | undefined;

  isPending: boolean;
};

type BranchCellRequest = {
  filters: BranchQueryFilters;
  grouping: BranchListGrouping;
  cellKeys: ReadonlyMap<string, BranchServerCellKeys>;
  pageSize: number;
  useOffsetContinuation?: boolean;
};

export function useBranchesServerGroups({
  collapsedGroups,
  enabled,
  filters,
  grouping,
  useOffsetContinuation,
}: {
  collapsedGroups: TableCollapsedGroups | undefined;
  enabled: boolean;

  filters: BranchQueryFilters;
  grouping: TableGroupingState | undefined;
  useOffsetContinuation?: boolean;
}): BranchesServerGroupsRead {
  const source = useBranchesDataSourceOptional();
  const { queryClient, queryIdentity, queryPolicy } = useBranchesQueryContext();
  const columnControlsEnabled = useFeatureFlagEnabledOptional(
    BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY
  );
  const primaryField = grouping?.primary.fieldId;
  const secondaryField = grouping?.secondary.fieldId;
  const serverGrouping = useMemo(
    () => branchServerGrouping(primaryField, secondaryField),
    [primaryField, secondaryField]
  );
  const population = useMemo(
    () => branchGroupPopulationFilters(filters),
    [filters]
  );

  const headerPopulation = useMemo(() => {
    const { sortKey: _sortKey, sortDir: _sortDir, ...unsorted } = population;
    return unsorted;
  }, [population]);
  const listGroups = source?.listGroups?.bind(source);
  const canRead =
    enabled &&
    columnControlsEnabled &&
    serverGrouping !== null &&
    listGroups !== undefined;
  const headers = useQuery(
    {
      queryKey: [
        ...branchRowQueryKeys.lists,
        source?.scope,
        branchQueryCacheScope(queryIdentity),
        "groups",
        headerPopulation,
        serverGrouping,
      ],
      queryFn: () => {
        if (!(listGroups && serverGrouping)) {
          throw new Error("The Branches grouped read names no grouping");
        }
        return listGroups(headerPopulation, serverGrouping);
      },
      enabled: canRead,
      ...commonQueryOptions(undefined, queryPolicy),

      refetchInterval: source
        ? pollIntervalFor(source, BRANCHES_LIST_REFETCH_INTERVAL_MS)
        : false,

      retry: false,
    },
    queryClient
  );
  const rekeyed = useMemo(
    () =>
      headers.data && serverGrouping
        ? branchServerBandHeaders(headers.data.groups, serverGrouping)
        : undefined,
    [headers.data, serverGrouping]
  );
  const pageSize = filters.limit ?? 0;
  const request = useMemo<BranchCellRequest | undefined>(
    () =>
      rekeyed && serverGrouping
        ? {
            filters: population,
            grouping: serverGrouping,
            cellKeys: rekeyed.cellKeys,
            pageSize,
            useOffsetContinuation,
          }
        : undefined,
    [rekeyed, serverGrouping, population, pageSize, useOffsetContinuation]
  );
  const controls = useMemo(
    () => ({
      collapsedGroups: collapsedGroups ?? NO_COLLAPSED_GROUPS,
      groupBy: grouping?.primary.fieldId ?? "none",
      groupOrder: grouping?.primary.order ?? "asc",
      secondaryGroupBy: grouping?.secondary.fieldId ?? "none",
      secondaryGroupOrder: grouping?.secondary.order ?? "asc",
    }),
    [collapsedGroups, grouping]
  );
  const cells = usePagedListGroupCollection({
    controls,
    groups: rekeyed?.headers,
    reader: BranchesGroupCells,
    request,
    rowId: branchRowId,
    refetchGroups: headers.refetch,
  });
  const cellRowIds = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(cells.cells).map(([id, cell]) => [
          id,
          cell.items.map(branchRowId),
        ])
      ),
    [cells.cells]
  );
  const headersData = headers.data;
  const refetchHeaders = headers.refetch;
  const {
    groupedContinuation,
    isError,
    loadingCellIds,
    refetch,
    retryFailedReads,
    rows,
    sources,
  } = cells;
  const ready = canRead && serverGrouping !== null && !headers.isError;
  const isPending = canRead && headers.isPending && !headers.isError;
  const serverGroups = useMemo(() => {
    if (!(ready && serverGrouping && headersData)) {
      return;
    }
    return {
      grouping: serverGrouping,
      headers: headersData.groups,
      rows,
      cellRowIds,
      continuation: groupedContinuation,
      loadingCellIds: useOffsetContinuation ? loadingCellIds : undefined,
      total: headersData.total,
      isError,
      refetch: () => {
        refetchHeaders();
        refetch();
      },
      retryAppend:
        useOffsetContinuation && isError && rows.length > 0
          ? retryFailedReads
          : undefined,
      sources,
    };
  }, [
    ready,
    serverGrouping,
    headersData,
    rows,
    cellRowIds,
    groupedContinuation,
    loadingCellIds,
    useOffsetContinuation,
    isError,
    refetch,
    retryFailedReads,
    refetchHeaders,
    sources,
  ]);
  return { serverGroups, isPending };
}

function BranchesGroupCells({
  cells,
  enabledCellIds,
  onCellChange,
  request,
}: PagedListGroupReaderProps<BranchRow, BranchCellRequest>) {
  return (
    <>
      {cells
        .filter((cell) => enabledCellIds.has(cell.id))
        .map((cell) => {
          const keys = request.cellKeys.get(cell.id);
          const filters = keys
            ? branchGroupCellFilters(
                request.filters,
                request.grouping,
                keys.groupKey,
                keys.secondaryGroupKey
              )
            : null;
          return filters ? (
            <BranchesGroupCellSource
              filters={filters}
              id={cell.id}
              key={cell.id}
              onChange={onCellChange}
              pageSize={request.pageSize}
              useOffsetContinuation={request.useOffsetContinuation}
            />
          ) : null;
        })}
    </>
  );
}

function BranchesGroupCellSource({
  filters,
  id,
  onChange,
  pageSize,
  useOffsetContinuation,
}: {
  filters: BranchQueryFilters;
  id: string;
  onChange: PagedListGroupReaderProps<
    BranchRow,
    BranchCellRequest
  >["onCellChange"];
  pageSize: number;
  useOffsetContinuation?: boolean;
}) {
  const source = useBranchesDataSourceOptional();
  const { queryClient, queryIdentity, queryPolicy } = useBranchesQueryContext();
  const query = useInfiniteQuery(
    {
      queryKey: [
        ...branchRowQueryKeys.lists,
        source?.scope,
        branchQueryCacheScope(queryIdentity),
        "group-cell",
        filters,
        pageSize,
        useOffsetContinuation,
      ],
      queryFn: ({
        pageParam,
      }: QueryFunctionContext<readonly unknown[], number | string>) =>
        readCellPage(source, {
          ...filters,
          limit: pageSize,
          ...(typeof pageParam === "string"
            ? { offset: 0, offsetCursor: pageParam }
            : { offset: pageParam }),
        }),
      initialPageParam: 0,
      getNextPageParam: (page: BranchListResponse) => {
        if (useOffsetContinuation && page.pageInfo?.continuation) {
          return page.pageInfo.continuation.nextCursor;
        }
        const hasMore = useOffsetContinuation
          ? branchPageHasUnservedRows(page)
          : page.hasMore;
        return hasMore && page.pageInfo
          ? page.pageInfo.offset + page.pageInfo.limit
          : undefined;
      },
      enabled: source !== null && pageSize > 0,
      ...commonQueryOptions(undefined, queryPolicy),
      refetchInterval: source
        ? pollIntervalFor(source, BRANCHES_LIST_REFETCH_INTERVAL_MS)
        : false,
    },
    queryClient
  );
  const fetchNextPage = usePagedListLoadMore(query);
  const pages = useMemo(() => {
    const received = query.data?.pages ?? [];
    const retained = useOffsetContinuation
      ? branchContinuationPages(received)
      : received;
    return retained.map((page) => ({
      items: adaptBranchRows(page.items, {
        now: resolveBranchCohortEvaluationNow(
          page.lastActiveCohort?.evaluationNow,
          page.pageInfo?.now
        ),
        preferCanonicalLastActive: true,
      }),
    }));
  }, [query.data, useOffsetContinuation]);
  useEffect(() => {
    onChange(id, {
      items: uniqueRowsInServerOrder(pages, branchRowId),
      pageCount: pages.length,
      hasNextPage: query.hasNextPage,
      isFetching: query.isFetchingNextPage || query.isLoading,
      isFetchingNextPage: query.isFetchingNextPage,
      isLoading: query.isLoading,
      isError: query.isError,
      fetchNextPage,
      refetch: query.refetch,
      // A rejected cursor (400) restarts the cell from its first page, as the
      // flat walk does, rather than resending the same cursor.
      retryRead:
        useOffsetContinuation && query.isFetchNextPageError
          ? () =>
              continueAfterFailedPage(
                {
                  error: query.error,
                  fetchNextPage: query.fetchNextPage,
                  refetch: query.refetch,
                },
                400
              )
          : undefined,
    });
  }, [
    id,
    onChange,
    fetchNextPage,
    pages,
    query.hasNextPage,
    query.isFetchingNextPage,
    query.isLoading,
    query.isError,
    query.isFetchNextPageError,
    query.error,
    query.fetchNextPage,
    query.refetch,
    useOffsetContinuation,
  ]);
  return null;
}

function readCellPage(
  source: BranchesDataSource | null,
  filters: BranchQueryFilters
): Promise<BranchListResponse> {
  if (!source) {
    throw new Error("The Branches grouped read has no source");
  }
  return readBranchOffsetPage(source, filters);
}

function branchRowId(row: BranchRow): string {
  return row.id;
}

const NO_COLLAPSED_GROUPS: TableCollapsedGroups = {};
