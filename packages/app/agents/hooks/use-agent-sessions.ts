"use client";

import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListResponse,
  AgentSessionsPageData,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import {
  type UseQueryOptions,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback, useRef } from "react";
import type {
  AgentSessionQueryFilters,
  AgentSessionUsageQueryFilters,
} from "../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSource } from "../data-source/provider";

import { agentSessionKeys } from "./agent-session-keys";
import { queryReadInitiator } from "./read-initiator";

export type {
  AgentSessionQueryFilters,
  AgentSessionUsageQueryFilters,
} from "../data-source/agent-sessions-data-source";

export function useAgentSessionUsage(
  filters: AgentSessionUsageQueryFilters = {},
  options?: Omit<
    UseQueryOptions<AgentSessionUsageSummary>,
    "queryKey" | "queryFn"
  >
) {
  const dataSource = useAgentSessionsDataSource();

  return useQuery({
    ...options,
    queryKey: agentSessionKeys.usage(dataSource.scope, filters),
    queryFn: ({ signal, client, queryKey }) =>
      dataSource.usage(filters, {
        signal,
        readInitiator: queryReadInitiator({ client, queryKey }),
      }),
    enabled: isAgentSessionQueryEnabled(filters) && (options?.enabled ?? true),
  });
}

export function useAgentSessions(
  filters: AgentSessionQueryFilters = {},
  options?: Omit<
    UseQueryOptions<AgentSessionListResponse>,
    "queryKey" | "queryFn"
  >
) {
  const dataSource = useAgentSessionsDataSource();

  return useQuery({
    ...options,
    queryKey: agentSessionKeys.list(dataSource.scope, filters),
    queryFn: (context) =>
      dataSource.list(filters, {
        readInitiator: queryReadInitiator(context),
      }),
    enabled: isAgentSessionQueryEnabled(filters) && (options?.enabled ?? true),
  });
}

export function useAgentSessionsPageData(
  filters: AgentSessionUsageQueryFilters = {},
  options?: Omit<UseQueryOptions<AgentSessionsPageData>, "queryKey" | "queryFn">
) {
  const dataSource = useAgentSessionsDataSource();

  return useQuery({
    ...options,
    queryKey: agentSessionKeys.pageData(dataSource.scope, filters),
    queryFn: ({ signal, client, queryKey }) =>
      dataSource.pageData(filters, {
        signal,
        readInitiator: queryReadInitiator({ client, queryKey }),
      }),
    enabled: isAgentSessionQueryEnabled(filters) && (options?.enabled ?? true),
  });
}

export function useAgentSessionDetail(
  id: string,
  options?: Omit<UseQueryOptions<AgentSessionDetail>, "queryKey" | "queryFn">
) {
  const dataSource = useAgentSessionsDataSource();

  return useQuery({
    ...options,
    queryKey: agentSessionKeys.detail(dataSource.scope, id),
    queryFn: (context) =>
      dataSource.detail(id, { readInitiator: queryReadInitiator(context) }),
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

export function useAgentSessionAnalytics(
  filters: AgentSessionQueryFilters = {},
  options?: Omit<UseQueryOptions<AgentSessionAnalytics>, "queryKey" | "queryFn">
) {
  const dataSource = useAgentSessionsDataSource();

  return useQuery({
    ...options,
    queryKey: agentSessionKeys.analytics(dataSource.scope, filters),
    queryFn: (context) =>
      dataSource.analytics(
        filters,
        dataSource.cancelsInFlightReads === false
          ? undefined
          : { signal: context.signal }
      ),
    enabled: isAgentSessionQueryEnabled(filters) && (options?.enabled ?? true),
  });
}

function isAgentSessionQueryEnabled(
  filters: AgentSessionQueryFilters
): boolean {
  return !(
    filters.viewerScope === AgentSessionViewerScope.Team && !filters.teamId
  );
}

export function useCancelAgentSessionsPageData(
  filters: AgentSessionUsageQueryFilters = {}
): () => void {
  const queryClient = useQueryClient();
  const dataSource = useAgentSessionsDataSource();
  const queryKey = agentSessionKeys.pageData(dataSource.scope, filters);
  const queryKeyRef = useRef(queryKey);
  queryKeyRef.current = queryKey;

  return useCallback(() => {
    queryClient.cancelQueries({ exact: true, queryKey: queryKeyRef.current });
  }, [queryClient]);
}

export function isAgentSessionEventsPagesKey(
  queryKey: readonly unknown[]
): boolean {
  const eventsSegmentIndex = agentSessionKeys.details().length + 2;
  return (
    queryKey.length === eventsSegmentIndex + 2 &&
    queryKey[eventsSegmentIndex] === "events"
  );
}
