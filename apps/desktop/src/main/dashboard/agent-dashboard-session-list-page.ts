import type { AgentSessionListResponse } from "@repo/api/src/types/agent-session";
import {
  type ListPageGroups,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import { ListQueryRefusal } from "@repo/api/src/types/list-query-expression";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import {
  type LocalSessionsListPageRefusal,
  readLocalSessionsListPage,
} from "../../shared/local-sessions-list-page.js";
import type {
  SharedAgentSessionsListGroupsResult,
  SharedAgentSessionsListPageResult,
  SharedAgentSessionsListRequest,
} from "../../shared/shared-agent-sessions-contract.js";
import {
  isLocalSessionGroupField,
  parseSessionGroupPredicate,
} from "../session/session-list-group-key.js";
import { SessionListQueryRefusedError } from "../session/session-list-query-compiler.js";
import { recordSessionListQueryExecution } from "../session/session-list-query-observability.js";
import type { LocalSessionGrouping } from "../session/shared-agent-sessions-groups.js";
import { clampLimit } from "../session/shared-agent-sessions-list-bounds.js";
import {
  coerceSharedAgentSessionsListRequest,
  coerceSharedQuery,
} from "./agent-dashboard-ipc-coercion.js";

export async function readSharedAgentSessionsListPage(
  value: unknown,
  readList: (
    request: SharedAgentSessionsListRequest
  ) => Promise<AgentSessionListResponse>
): Promise<SharedAgentSessionsListPageResult> {
  const result = await readListPageOrRefusal(value, readList);
  if ("refused" in result) {
    recordSessionListQueryExecution(ListQueryExecution.Refused);
  }
  return result;
}

function readListPageOrRefusal(
  value: unknown,
  readList: (
    request: SharedAgentSessionsListRequest
  ) => Promise<AgentSessionListResponse>
): Promise<SharedAgentSessionsListPageResult> {
  const { cursor, ...rest } = coerceSharedQuery(value);
  if (cursor !== undefined && typeof cursor !== "string") {
    return Promise.resolve({ refused: ListPageRefusal.CursorMalformed });
  }
  const filters = coerceListRequestOrRefusal(rest);
  if ("refused" in filters) {
    return Promise.resolve(filters);
  }
  if (parseSessionGroupPredicate(filters.request.group) === undefined) {
    return Promise.resolve({ refused: ListQueryRefusal.UnsupportedField });
  }
  return readLocalSessionsListPage(
    {
      filters: filters.request,
      limit: clampLimit(filters.request.limit),
      ...(cursor === undefined ? {} : { cursor }),
    },
    readList
  );
}

export async function readSharedAgentSessionsListGroups(
  value: unknown,
  readGroups: (
    request: SharedAgentSessionsListRequest,
    grouping: LocalSessionGrouping,
    limit: number
  ) => Promise<ListPageGroups>
): Promise<SharedAgentSessionsListGroupsResult> {
  const { groupBy, secondaryGroupBy, ...rest } = coerceSharedQuery(value);
  const filters = coerceListRequestOrRefusal(rest);
  if ("refused" in filters) {
    recordSessionListQueryExecution(ListQueryExecution.Refused);
    return filters;
  }
  if (
    !(
      isLocalSessionGroupField(groupBy) &&
      (secondaryGroupBy === undefined ||
        isLocalSessionGroupField(secondaryGroupBy))
    )
  ) {
    recordSessionListQueryExecution(ListQueryExecution.Refused);
    return { refused: ListQueryRefusal.UnsupportedField };
  }
  return {
    groups: await readGroups(
      filters.request,
      secondaryGroupBy === undefined
        ? { groupBy }
        : { groupBy, secondaryGroupBy },
      clampLimit(filters.request.limit)
    ),
  };
}

function coerceListRequestOrRefusal(
  value: Record<string, unknown>
):
  | { request: SharedAgentSessionsListRequest }
  | { refused: LocalSessionsListPageRefusal } {
  try {
    return { request: coerceSharedAgentSessionsListRequest(value) };
  } catch (error) {
    if (error instanceof SessionListQueryRefusedError) {
      return { refused: error.refused.code };
    }
    throw error;
  }
}
