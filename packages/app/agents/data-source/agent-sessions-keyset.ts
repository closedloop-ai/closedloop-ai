import type { AgentSessionKeysetListPage } from "@repo/api/src/types/agent-session-list-contract";
import { SESSION_SORT_RULES_QUERY_PARAM } from "@repo/api/src/types/agent-session-sort";
import {
  type ListPageGroups,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  buildSessionListQueryUrlParams,
  SESSION_SORT_BY_PARAM,
  SESSION_SORT_DIR_PARAM,
} from "@repo/api/src/types/list-query-client-requests";
import { SESSION_LIST_FIELD_BY_LEGACY_PARAM } from "@repo/api/src/types/session-list-query-registry";
import {
  listPageGroupsSchema,
  listPageSchema,
} from "@repo/app/shared/lib/list-page-response-schema";
import { z } from "zod";
import type { AgentSessionQueryFilters } from "./agent-sessions-data-source";

export type AgentSessionsKeysetRequest = {
  filters: AgentSessionQueryFilters;
  limit: number;
  cursor?: string;
  group?: AgentSessionsKeysetGroupKey;
};

export type AgentSessionsKeysetGrouping = {
  groupBy: string;
  secondaryGroupBy?: string;
};

export type AgentSessionsKeysetGroupKey = AgentSessionsKeysetGrouping & {
  groupKey: string;
  secondaryGroupKey?: string;
};

export type AgentSessionsKeysetGroupsRequest = AgentSessionsKeysetGrouping & {
  filters: AgentSessionQueryFilters;
  limit: number;
};

const SESSION_SORT_PARAMS: ReadonlySet<string> = new Set([
  SESSION_SORT_BY_PARAM,
  SESSION_SORT_DIR_PARAM,
  SESSION_SORT_RULES_QUERY_PARAM,
]);

const keysetPageSchema = listPageSchema.extend({
  componentScope: z.string().optional(),
});

export function agentSessionsKeysetSearchParams(
  request: AgentSessionsKeysetRequest
): URLSearchParams {
  const {
    countOnly: _countOnly,
    search: _localSearch,
    listSearch,
    limit: _limit,
    offset: _offset,
    ...listFilters
  } = request.filters;
  const legacy: Record<string, unknown> = {
    ...listFilters,
    ...(listSearch ? { search: listSearch } : {}),
  };
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(
    buildSessionListQueryUrlParams(legacy) ?? scopeParamsOnly(legacy)
  )) {
    if (value !== undefined && value !== null) {
      params.set(name, String(value));
    }
  }
  params.set("pageMode", ListPageMode.Keyset);
  params.set("limit", String(request.limit));
  if (request.cursor !== undefined) {
    params.set("cursor", request.cursor);
  }
  if (request.group !== undefined) {
    setGroupingParams(params, request.group);
    params.set("groupKey", request.group.groupKey);
    if (request.group.secondaryGroupKey !== undefined) {
      params.set("secondaryGroupKey", request.group.secondaryGroupKey);
    }
    params.set("includeAggregates", "false");
  }
  return params;
}

export async function readAgentSessionsKeysetGroups(
  api: { get: <T>(path: string) => Promise<T> },
  request: AgentSessionsKeysetGroupsRequest
): Promise<ListPageGroups> {
  const params = agentSessionsKeysetSearchParams({
    filters: request.filters,
    limit: request.limit,
  });
  params.set("view", ListPageView.Groups);
  setGroupingParams(params, request);
  return listPageGroupsSchema.parse(
    await api.get<unknown>(`/agent-sessions?${params.toString()}`)
  );
}

function setGroupingParams(
  params: URLSearchParams,
  grouping: AgentSessionsKeysetGrouping
): void {
  params.set("groupBy", grouping.groupBy);
  if (grouping.secondaryGroupBy !== undefined) {
    params.set("secondaryGroupBy", grouping.secondaryGroupBy);
  }
}

export async function readAgentSessionsKeysetPage(
  api: { get: <T>(path: string) => Promise<T> },
  request: AgentSessionsKeysetRequest
): Promise<AgentSessionKeysetListPage> {
  const response = await api.get<unknown>(
    `/agent-sessions?${agentSessionsKeysetSearchParams(request).toString()}`
  );
  const page = keysetPageSchema.parse(response);
  if (page.hasMore && !page.nextCursor) {
    throw new Error("Sessions keyset page has more rows but no cursor");
  }
  return {
    ...page,
    items: page.items as AgentSessionKeysetListPage["items"],
  };
}

function scopeParamsOnly(
  legacy: Record<string, unknown>
): Record<string, unknown> {
  for (const [name, value] of Object.entries(legacy)) {
    if (
      (SESSION_LIST_FIELD_BY_LEGACY_PARAM.has(name) ||
        SESSION_SORT_PARAMS.has(name)) &&
      !isAbsent(value)
    ) {
      throw new Error(
        `Sessions keyset request cannot state ${name} as a listQuery`
      );
    }
  }
  return Object.fromEntries(
    Object.entries(legacy).filter(
      ([name]) =>
        !(
          SESSION_LIST_FIELD_BY_LEGACY_PARAM.has(name) ||
          SESSION_SORT_PARAMS.has(name)
        )
    )
  );
}

function isAbsent(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) && value.length === 0)
  );
}
