import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_PARAM } from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { normalizeSessionStatus } from "@repo/api/src/types/session-status";
import { z } from "zod";

const LIST_QUERY_FIELDS_SCHEMA = z.object({
  filters: z.array(z.object({ field: z.string() })).optional(),
});

/**
 * ISS-13034 (PLN-2230 T-6.6): `GET /agent-sessions` as the route answers it.
 * The Sessions page reads keyset pages, here every matching row on one page,
 * and a grouped list's headers and per-group pages; any other read of the
 * route, such as the outside-window probe, still gets the offset envelope.
 */
export function sessionsListFixtureBody<
  TEnvelope extends { items: AgentSessionListItem[]; total: number },
>(searchParams: URLSearchParams, envelope: TEnvelope) {
  if (searchParams.get("pageMode") !== ListPageMode.Keyset) {
    return envelope;
  }
  const pageInfo = {
    capability: LIST_PAGE_CAPABILITY,
    limit: Number.parseInt(searchParams.get("limit") ?? "", 10) || 1,
    now: new Date().toISOString(),
  };
  if (searchParams.get("view") === ListPageView.Groups) {
    return {
      groups: groupHeaders(searchParams, envelope.items),
      total: envelope.items.length,
      pageInfo,
    };
  }
  const items = envelope.items.filter(
    (row) =>
      inGroup(row, searchParams.get("groupBy"), searchParams.get("groupKey")) &&
      inGroup(
        row,
        searchParams.get("secondaryGroupBy"),
        searchParams.get("secondaryGroupKey")
      )
  );
  return {
    items,
    hasMore: false,
    ...(searchParams.has("groupKey") ? {} : { total: envelope.total }),
    pageInfo,
  };
}

/** Whether a keyset read's `listQuery` filters on `field`. */
export function keysetReadFiltersOn(
  searchParams: URLSearchParams,
  field: string
): boolean {
  const raw = searchParams.get(LIST_QUERY_EXPRESSION_PARAM);
  if (raw === null) {
    return false;
  }
  const parsed = LIST_QUERY_FIELDS_SCHEMA.parse(JSON.parse(raw));
  return (parsed.filters ?? []).some((filter) => filter.field === field);
}

/** The headers a `view=groups` read answers, in the rows' first-seen order. */
function groupHeaders(
  searchParams: URLSearchParams,
  rows: readonly AgentSessionListItem[]
) {
  const groupValue = groupValueOf(searchParams.get("groupBy")) ?? (() => null);
  const subgroupValue = groupValueOf(searchParams.get("secondaryGroupBy"));
  const groups = new Map<string | null, Map<string | null, number>>();
  for (const row of rows) {
    const key = groupValue(row);
    const cells = groups.get(key) ?? new Map<string | null, number>();
    const subKey = subgroupValue ? subgroupValue(row) : null;
    cells.set(subKey, (cells.get(subKey) ?? 0) + 1);
    groups.set(key, cells);
  }
  return [...groups].map(([key, cells]) => ({
    key,
    count: [...cells.values()].reduce((sum, count) => sum + count, 0),
    ...(subgroupValue
      ? { subgroups: [...cells].map(([sub, count]) => ({ key: sub, count })) }
      : {}),
  }));
}

function inGroup(
  row: AgentSessionListItem,
  field: string | null,
  key: string | null
): boolean {
  const groupValue = groupValueOf(field);
  if (groupValue === undefined || key === null) {
    return true;
  }
  return groupValue(row) === (key === LIST_PAGE_EMPTY_GROUP_KEY ? null : key);
}

function groupValueOf(field: string | null) {
  return field !== null && Object.hasOwn(GROUP_VALUE, field)
    ? GROUP_VALUE[field]
    : undefined;
}

/** Each groupable field's value, as the route's group SQL reads it. */
const GROUP_VALUE: Readonly<
  Record<string, (row: AgentSessionListItem) => string | null>
> = {
  [SessionListField.Status]: (row) => normalizeSessionStatus(row.status),
  [SessionListField.User]: (row) => row.assignee?.id ?? null,
  [SessionListField.Harness]: (row) => row.harness.trim().toLowerCase() || null,
  [SessionListField.Model]: (row) => row.model?.trim() || null,
  [SessionListField.Priority]: (row) => row.priority ?? null,
};
