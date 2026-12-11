"use client";

import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import {
  usePagedListPages,
  usePagedListWalk,
} from "@repo/app/shared/hooks/use-paged-list-source";
import type {
  PagedListSource,
  PagedListWalk,
} from "@repo/app/shared/lib/paged-list-source";
import type { InfiniteData, QueryStatus } from "@tanstack/react-query";
import { SESSIONS_LIST_LOADING_LABEL } from "../components/sessions/sessions-list-loading-labels";
import type { SessionsGroupedCells } from "../components/sessions/sessions-list-surface-v2-props";
import type { AgentSessionQueryFilters } from "../data-source/agent-sessions-data-source";
import type {
  AgentSessionsKeysetGroupsRequest,
  AgentSessionsKeysetRequest,
} from "../data-source/agent-sessions-keyset";
import { useAgentSessionsDataSource } from "../data-source/provider";
import { agentSessionKeys } from "./agent-session-keys";

export type SessionsKeysetRow = AgentSessionKeysetListPage["items"][number];

export type AgentSessionsKeysetWalk = PagedListSource<
  SessionsKeysetRow,
  AgentSessionsKeysetGroupsRequest
> &
  SessionsGroupedCells & {
    facets: ListFacetCounts | undefined;
    firstPage: AgentSessionKeysetListPage | undefined;
    isStale: boolean;
    isContinuationError: boolean;
  };

export type AgentSessionsKeysetPoll = {
  refetchInterval?: (walk: {
    data: InfiniteData<AgentSessionKeysetListPage, string | null> | undefined;
    status: QueryStatus;
  }) => number | false;
  refetchIntervalInBackground?: boolean;
};

export function useAgentSessionsKeysetWalk(
  filters: AgentSessionQueryFilters,
  {
    enabled,
    limit,
    restoreKey = null,
    ...poll
  }: AgentSessionsKeysetPoll & {
    enabled: boolean;
    limit: number;
    restoreKey?: string | null;
  }
): AgentSessionsKeysetWalk {
  const { query, scope } = useAgentSessionsKeysetPages(
    { filters, limit },
    { enabled, ...poll }
  );
  const walk: PagedListWalk<SessionsKeysetRow> = usePagedListWalk(
    query,
    sessionRowId
  );
  return {
    ...walk,
    isFetching: query.isFetchingNextPage || query.isLoading,
    queryIdentity: [scope, filters, limit],
    restoreKey,
    loadingLabel: SESSIONS_LIST_LOADING_LABEL,
    batchColumns: [],
    facets: query.data?.pages[0]?.facets,
    firstPage: query.data?.pages[0],
    isStale: query.isStale,
    isContinuationError: query.isError && query.hasNextPage,
  };
}

export function useAgentSessionsKeysetPages(
  request: Omit<AgentSessionsKeysetRequest, "cursor">,
  { enabled, ...poll }: AgentSessionsKeysetPoll & { enabled: boolean }
) {
  const dataSource = useAgentSessionsDataSource();
  const listPage = dataSource.listPage.bind(dataSource);
  const query = usePagedListPages<AgentSessionKeysetListPage>({
    queryScope: [...agentSessionKeys.lists(), dataSource.scope, "keyset"],
    request,
    pageSize: request.limit,
    readPage: (cursor, limit) =>
      listPage({
        ...request,
        limit: limit ?? request.limit,
        ...(cursor === null ? {} : { cursor }),
      }),
    enabled: enabled && isReadableScope(request.filters),
    ...poll,
  });
  return { query, scope: dataSource.scope };
}

export function isReadableScope(filters: AgentSessionQueryFilters): boolean {
  return !(
    filters.viewerScope === AgentSessionViewerScope.Team && !filters.teamId
  );
}

export function sessionRowId(row: SessionsKeysetRow): string {
  return row.id;
}
