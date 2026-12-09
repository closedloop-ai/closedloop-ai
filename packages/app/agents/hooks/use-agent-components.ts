"use client";

import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponentDetail,
  type AgentComponentListResponse,
  type AgentComponentQueryFilters,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_PAGE_SIZE } from "@repo/api/src/utils/agent-component-page-data";
import { collectComponentPopulation } from "@repo/api/src/utils/agent-component-population";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { useAgentComponentsDataSource } from "../data-source/provider";

export type { AgentComponentQueryFilters } from "@repo/api/src/types/agent-component";

export type AgentComponentsQueryIdentity = {
  cacheScope?: string;
};

export const agentComponentKeys = {
  all: ["agent-components"] as const,
  lists: () => [...agentComponentKeys.all, "list"] as const,
  list: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: AgentComponentsQueryIdentity
  ) =>
    [
      ...agentComponentKeys.lists(),
      scope,
      cacheScope(identity),
      filters,
    ] as const,
  population: (
    scope: string,
    filters: Record<string, unknown>,
    identity?: AgentComponentsQueryIdentity
  ) =>
    [
      ...agentComponentKeys.lists(),
      "complete",
      scope,
      cacheScope(identity),
      filters,
    ] as const,
  pageDatas: () => [...agentComponentKeys.all, "page-data"] as const,
  pageData: (
    scope: string,
    request: Record<string, unknown>,
    identity?: AgentComponentsQueryIdentity
  ) =>
    [
      ...agentComponentKeys.pageDatas(),
      scope,
      cacheScope(identity),
      request,
    ] as const,
  details: () => [...agentComponentKeys.all, "detail"] as const,
  detail: (
    scope: string,
    slug: string,
    identity?: AgentComponentsQueryIdentity
  ) =>
    [
      ...agentComponentKeys.details(),
      scope,
      cacheScope(identity),
      slug,
    ] as const,
  versionUsage: (
    scope: string,
    slug: string,
    versionHashes: readonly string[],
    identity?: AgentComponentsQueryIdentity
  ) =>
    [
      ...agentComponentKeys.details(),
      scope,
      cacheScope(identity),
      slug,
      "version-usage",
      [...versionHashes],
    ] as const,
};

export function useAgentComponents(
  filters: AgentComponentQueryFilters = {},
  options?: Omit<
    UseQueryOptions<AgentComponentListResponse>,
    "queryKey" | "queryFn"
  >,
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();
  const queryKey = agentComponentKeys.list(dataSource.scope, filters, identity);

  return useQuery({
    queryKey,
    queryFn: () => dataSource.list(filters),
    ...options,
  });
}

export function useCompleteAgentComponents(
  filters: AgentComponentQueryFilters = {},
  options?: Omit<
    UseQueryOptions<AgentComponentListResponse>,
    "queryKey" | "queryFn"
  >,
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();

  return useQuery({
    queryKey: agentComponentKeys.population(
      dataSource.scope,
      filters,
      identity
    ),
    queryFn: () =>
      collectComponentPopulation(
        (page) => dataSource.list({ ...filters, ...page }),
        {
          pageSize: filters.limit ?? DEFAULT_POPULATION_PAGE_SIZE,
          offset: filters.offset,
          maxPageSize: AGENT_COMPONENT_INVENTORY_CAP,
        }
      ),
    ...options,
  });
}

export function useAgentComponentDetail(
  slug: string,
  options?: Omit<UseQueryOptions<AgentComponentDetail>, "queryKey" | "queryFn">,
  identity?: AgentComponentsQueryIdentity
) {
  const dataSource = useAgentComponentsDataSource();

  return useQuery({
    queryKey: agentComponentKeys.detail(dataSource.scope, slug, identity),
    queryFn: () => dataSource.detail(slug),
    enabled: Boolean(slug),
    ...options,
  });
}

function cacheScope(identity?: AgentComponentsQueryIdentity): string {
  return identity?.cacheScope ?? "default";
}

const DEFAULT_POPULATION_PAGE_SIZE = AGENT_COMPONENT_PAGE_SIZE;
