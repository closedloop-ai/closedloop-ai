import type { AgentSessionListItem } from "@repo/api/src/types/agent-session.ts";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract.ts";
import { SessionListField } from "@repo/api/src/types/list-query-fields.ts";
import { normalizeSessionStatus } from "@repo/api/src/types/session-status.ts";
import { z } from "zod";

const MOCK_CURSOR_SCHEMA = z.object({ offset: z.number().int().min(0) });

export function isKeysetListRequest(requestUrl: string): boolean {
  return (
    new URL(requestUrl).searchParams.get("pageMode") === ListPageMode.Keyset
  );
}

export function sessionsKeysetPage<TRow extends KeysetMockRow>(
  requestUrl: string,
  allRows: readonly TRow[],
  total: number,
  paginate: boolean
) {
  const params = new URL(requestUrl).searchParams;
  if (params.get("view") === ListPageView.Groups) {
    return sessionsKeysetGroups(params, allRows);
  }
  const rows = allRows.filter(
    (row) =>
      inGroup(row, params.get("groupBy"), params.get("groupKey")) &&
      inGroup(
        row,
        params.get("secondaryGroupBy"),
        params.get("secondaryGroupKey")
      )
  );
  const cursor = params.get("cursor");
  const limit = Number.parseInt(params.get("limit") ?? "", 10);
  const start = cursor === null ? 0 : mockCursorOffset(cursor);
  const end = paginate && Number.isFinite(limit) ? start + limit : rows.length;
  const hasMore = end < rows.length;
  return {
    items: rows.slice(start, end),
    hasMore,
    ...(hasMore ? { nextCursor: mockCursor(end) } : {}),
    ...(cursor === null && !params.has("groupKey") ? { total } : {}),
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: Number.isFinite(limit) ? limit : rows.length,
      now: new Date().toISOString(),
    },
  };
}

export function sessionsListResponseBody<
  TEnvelope extends { items: KeysetMockRow[]; total?: number },
>(requestUrl: string, envelope: TEnvelope) {
  return isKeysetListRequest(requestUrl)
    ? sessionsKeysetPage(
        requestUrl,
        envelope.items,
        envelope.total ?? envelope.items.length,
        false
      )
    : envelope;
}

function sessionsKeysetGroups(
  params: URLSearchParams,
  rows: readonly KeysetMockRow[]
) {
  const groupValue = groupValueOf(params.get("groupBy")) ?? (() => null);
  const subgroupValue = groupValueOf(params.get("secondaryGroupBy"));
  const groups = new Map<string | null, Map<string | null, number>>();
  for (const row of rows) {
    const cells = groups.get(groupValue(row)) ?? new Map();
    const subKey = subgroupValue ? subgroupValue(row) : null;
    cells.set(subKey, (cells.get(subKey) ?? 0) + 1);
    groups.set(groupValue(row), cells);
  }
  return {
    groups: [...groups].map(([key, cells]) => ({
      key,
      count: [...cells.values()].reduce((sum, count) => sum + count, 0),
      ...(subgroupValue
        ? { subgroups: [...cells].map(([sub, count]) => ({ key: sub, count })) }
        : {}),
    })),
    total: rows.length,
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: Number.parseInt(params.get("limit") ?? "1", 10),
      now: new Date().toISOString(),
    },
  };
}

function inGroup(
  row: KeysetMockRow,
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

const GROUP_VALUE: Readonly<
  Record<string, (row: KeysetMockRow) => string | null>
> = {
  [SessionListField.Status]: (row) => normalizeSessionStatus(row.status),
  [SessionListField.User]: (row) => row.assignee?.id ?? null,
  [SessionListField.Harness]: (row) =>
    row.harness?.trim().toLowerCase() || null,
  [SessionListField.Model]: (row) => row.model?.trim() || null,
  [SessionListField.Priority]: (row) => row.priority ?? null,
};

function mockCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset })).toString("base64url");
}

function mockCursorOffset(cursor: string): number {
  const decoded: unknown = JSON.parse(
    Buffer.from(cursor, "base64url").toString("utf8")
  );
  return MOCK_CURSOR_SCHEMA.parse(decoded).offset;
}

type KeysetMockRow = Pick<AgentSessionListItem, "status"> &
  Partial<
    Pick<AgentSessionListItem, "assignee" | "harness" | "model" | "priority">
  >;
