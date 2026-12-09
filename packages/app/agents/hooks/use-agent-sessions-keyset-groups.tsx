"use client";

import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import { useCustomFields } from "@repo/app/custom-fields/hooks/use-custom-fields";
import { usePagedListGroupCollection } from "@repo/app/shared/hooks/use-paged-list-group-collection";
import {
  usePagedListIdentity,
  usePagedListLoadMore,
} from "@repo/app/shared/hooks/use-paged-list-source";
import {
  type PagedListGroupReaderProps,
  uniqueRowsInServerOrder,
} from "@repo/app/shared/lib/paged-list-source";
import type { TableCollapsedGroups } from "@repo/app/shared/lib/table-collapsed-groups";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { SESSIONS_LIST_LOADING_LABEL } from "../components/sessions/sessions-list-loading-labels";
import type { AgentSessionQueryFilters } from "../data-source/agent-sessions-data-source";
import type {
  AgentSessionsKeysetGrouping,
  AgentSessionsKeysetGroupsRequest,
  AgentSessionsKeysetRequest,
} from "../data-source/agent-sessions-keyset";
import { useAgentSessionsDataSource } from "../data-source/provider";
import type { SessionGroupBy } from "../lib/session-grouping";
import { resolveSessionsActiveRefetchInterval } from "../lib/sessions-active-refetch";
import {
  type SessionsGroupedView,
  sessionsCustomFieldsServerGroupable,
  sessionsGroupingCustomFieldIds,
  sessionsKeysetGrouping,
} from "../lib/sessions-keyset-grouping";
import {
  reconcileSessionsGrouping,
  toTableGroupingState,
} from "../lib/sessions-list-view-adapter";
import type { SessionsViewMemory } from "../lib/sessions-remembered-view";
import { agentSessionKeys } from "./agent-session-keys";
import {
  type AgentSessionsKeysetPoll,
  type AgentSessionsKeysetWalk,
  isReadableScope,
  type SessionsKeysetRow,
  sessionRowId,
  useAgentSessionsKeysetPages,
  useAgentSessionsKeysetWalk,
} from "./use-agent-sessions-keyset";

export function useAgentSessionsKeysetRead(
  filters: AgentSessionQueryFilters,
  {
    enabled,
    groupedView,
    limit,
    ...poll
  }: AgentSessionsKeysetPoll & {
    enabled: boolean;
    groupedView: SessionsGroupedView;
    limit: number;
  }
): { walk: AgentSessionsKeysetWalk; sources: ReactNode } {
  const { grouping, isDeciding } = useSessionsKeysetServerGrouping(
    groupedView.grouping,
    enabled
  );
  const flat = useAgentSessionsKeysetWalk(filters, {
    enabled: enabled && !isDeciding && grouping === null,
    limit,
    ...poll,
  });
  const grouped = useAgentSessionsKeysetGroupedWalk(filters, {
    enabled: enabled && grouping !== null,
    grouping,
    groupedView,
    limit,
  });
  return grouping === null ? { walk: flat, sources: null } : grouped;
}

function useAgentSessionsKeysetGroupedWalk(
  filters: AgentSessionQueryFilters,
  {
    enabled,
    grouping,
    groupedView,
    limit,
  }: {
    enabled: boolean;
    grouping: AgentSessionsKeysetGrouping | null;
    groupedView: SessionsGroupedView;
    limit: number;
  }
): { walk: AgentSessionsKeysetWalk; sources: ReactNode } {
  const dataSource = useAgentSessionsDataSource();
  const identity = usePagedListIdentity();
  const listGroups = dataSource.listGroups.bind(dataSource);
  const groupBy = grouping?.groupBy;
  const secondaryGroupBy = grouping?.secondaryGroupBy;
  const request = useMemo<AgentSessionsKeysetGroupsRequest | undefined>(
    () =>
      groupBy === undefined
        ? undefined
        : {
            filters,
            limit,
            groupBy,
            ...(secondaryGroupBy === undefined ? {} : { secondaryGroupBy }),
          },
    [filters, limit, groupBy, secondaryGroupBy]
  );
  const [loadedRows, setLoadedRows] =
    useState<readonly SessionsKeysetRow[]>(NO_LOADED_ROWS);
  const headers = useQuery({
    queryKey: [
      ...agentSessionKeys.lists(),
      dataSource.scope,
      "keyset-groups",
      identity,
      request,
    ],
    queryFn: () => {
      if (!request) {
        throw new Error("The Sessions grouped read names no grouping");
      }
      return listGroups(request);
    },
    enabled: enabled && request !== undefined && isReadableScope(filters),
    refetchInterval: (query) =>
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: loadedRows,
        status: query.state.status,
      }),
    refetchIntervalInBackground: false,
  });
  const { grouping: view, collapsedGroups } = groupedView;
  const controls = useMemo(
    () => ({
      collapsedGroups,
      groupBy: view.primary.fieldId ?? "none",
      groupOrder: view.primary.order,
      secondaryGroupBy: view.secondary.fieldId ?? "none",
      secondaryGroupOrder: view.secondary.order,
    }),
    [collapsedGroups, view]
  );
  const cells = usePagedListGroupCollection({
    controls,
    groups: headers.data?.groups,
    reader: SessionsKeysetCells,
    request,
    rowId: sessionRowId,
    refetchGroups: headers.refetch,
  });
  if (!sameRows(loadedRows, cells.rows)) {
    setLoadedRows(cells.rows);
  }
  const cellRowIds = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(cells.cells).map(([id, cell]) => [
          id,
          cell.items.map(sessionRowId),
        ])
      ),
    [cells.cells]
  );
  const continuation = cells.groupedContinuation;
  const walk: AgentSessionsKeysetWalk = {
    rows: cells.rows,
    total: headers.data?.total ?? null,
    hasData: headers.data !== undefined,
    hasMore: continuation?.hasMore ?? false,
    loadedVersion: continuation?.loadedVersion ?? 0,
    isLoading: headers.isLoading || cells.isLoading,
    isFetching: cells.isFetching,
    isFetchingNextPage: cells.isFetchingNextPage,
    loadingCellIds: cells.loadingCellIds,
    isError: headers.isError || cells.isError,
    loadMore: continuation?.loadMore ?? noop,
    refetch: (options) => {
      cells.refetch(options);
      return headers.refetch(options);
    },
    queryIdentity: [dataSource.scope, request],
    restoreKey: null,
    loadingLabel: SESSIONS_LIST_LOADING_LABEL,
    batchColumns: [],
    groups: headers.data?.groups,
    ...(request === undefined ? {} : { groupRequest: request }),
    facets: undefined,
    firstPage: undefined,
    isStale: headers.isStale,
    isContinuationError: cells.active.some((cell) => {
      const state = cells.cells[cell.id];
      return Boolean(
        state?.isError && (state.items.length === 0 || state.hasNextPage)
      );
    }),
    cellRowIds,
    isFirstPageLoading: headers.isLoading || cells.isFirstPageLoading,
    hasUnloadedCells: cells.hasUnloadedCells,
    ...(continuation === undefined
      ? {}
      : { groupedContinuation: continuation }),
  };
  return { walk, sources: cells.sources };
}

function SessionsKeysetCells({
  cells,
  enabledCellIds,
  onCellChange,
  request,
}: PagedListGroupReaderProps<
  SessionsKeysetRow,
  AgentSessionsKeysetGroupsRequest
>) {
  const { filters, limit, groupBy, secondaryGroupBy } = request;
  return (
    <>
      {cells
        .filter((cell) => enabledCellIds.has(cell.id))
        .map((cell) => (
          <SessionsKeysetCellSource
            id={cell.id}
            key={cell.id}
            onChange={onCellChange}
            request={{
              filters,
              limit,
              group: {
                groupBy,
                groupKey: cell.groupKey ?? LIST_PAGE_EMPTY_GROUP_KEY,
                ...(cell.secondaryGroupKey === undefined ||
                secondaryGroupBy === undefined
                  ? {}
                  : {
                      secondaryGroupBy,
                      secondaryGroupKey:
                        cell.secondaryGroupKey ?? LIST_PAGE_EMPTY_GROUP_KEY,
                    }),
              },
            }}
          />
        ))}
    </>
  );
}

function SessionsKeysetCellSource({
  id,
  onChange,
  request,
}: {
  id: string;
  onChange: PagedListGroupReaderProps<
    SessionsKeysetRow,
    AgentSessionsKeysetGroupsRequest
  >["onCellChange"];
  request: Omit<AgentSessionsKeysetRequest, "cursor">;
}) {
  const { query } = useAgentSessionsKeysetPages(request, {
    enabled: true,
    refetchInterval: ({ data, status }) =>
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: data?.pages.flatMap((page) => page.items),
        status,
      }),
    refetchIntervalInBackground: false,
  });
  const fetchNextPage = usePagedListLoadMore(query);
  useEffect(() => {
    onChange(id, {
      items: uniqueRowsInServerOrder(query.data?.pages ?? [], sessionRowId),
      pageCount: query.data?.pages.length ?? 0,
      hasNextPage: query.hasNextPage,
      isFetching: query.isFetchingNextPage || query.isLoading,
      isFetchingNextPage: query.isFetchingNextPage,
      isLoading: query.isLoading,
      isError: query.isError,
      fetchNextPage,
      refetch: (options) => {
        query.refetch(options);
      },
    });
  }, [
    id,
    onChange,
    fetchNextPage,
    query.data,
    query.hasNextPage,
    query.isFetchingNextPage,
    query.isLoading,
    query.isError,
    query.refetch,
  ]);
  return null;
}

function noop() {}

export function useSessionsGroupedView(
  groupBy: SessionGroupBy,
  memory?: Pick<SessionsViewMemory, "collapsedGroups" | "localView">
): [SessionsGroupedView, (view: SessionsGroupedView) => void] {
  const [reported, setReported] = useState<SessionsGroupedView | null>(null);
  const report = useCallback((next: SessionsGroupedView) => {
    setReported((current) =>
      current !== null && JSON.stringify(current) === JSON.stringify(next)
        ? current
        : next
    );
  }, []);
  const rememberedGrouping = memory?.localView.grouping;
  const rememberedCollapsedGroups = memory?.collapsedGroups;
  const view = useMemo(
    () => ({
      grouping: reconcileSessionsGrouping(
        groupBy,
        reported?.grouping ??
          rememberedGrouping ??
          toTableGroupingState(groupBy)
      ),
      collapsedGroups:
        reported?.collapsedGroups ??
        rememberedCollapsedGroups ??
        EMPTY_COLLAPSED_GROUPS,
    }),
    [groupBy, rememberedCollapsedGroups, rememberedGrouping, reported]
  );
  return [view, report];
}

const EMPTY_COLLAPSED_GROUPS: TableCollapsedGroups = {};
const NO_LOADED_ROWS: readonly SessionsKeysetRow[] = [];
const NO_CUSTOM_FIELDS: readonly CustomFieldWithOptions[] = [];

function sameRows(
  a: readonly SessionsKeysetRow[],
  b: readonly SessionsKeysetRow[]
): boolean {
  return a.length === b.length && a.every((row, index) => row === b[index]);
}

function useSessionsKeysetServerGrouping(
  view: TableGroupingState,
  enabled: boolean
): { grouping: AgentSessionsKeysetGrouping | null; isDeciding: boolean } {
  const named = sessionsKeysetGrouping(view);
  const fieldIds = named === null ? [] : sessionsGroupingCustomFieldIds(view);
  const customFields = useCustomFields({
    enabled: enabled && fieldIds.length > 0,
  });
  const groupable = sessionsCustomFieldsServerGroupable(
    fieldIds,
    loadedCustomFields(customFields)
  );
  return {
    grouping: groupable === true ? named : null,
    isDeciding: groupable === undefined,
  };
}

function loadedCustomFields(query: {
  data: CustomFieldWithOptions[] | undefined;
  isError: boolean;
}): readonly CustomFieldWithOptions[] | undefined {
  if (Array.isArray(query.data)) {
    return query.data;
  }
  return query.isError ? NO_CUSTOM_FIELDS : undefined;
}
