import {
  ASSIGNED_TREE_SORT_TEXT_ORDERING,
  AssignedTreeSortKey,
  priorityRankOrNull,
} from "@repo/api/src/types/assigned-tree-sort";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListGroupHeader,
  type ListPage,
  type ListPageInfo,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { listQueryExpressionSchema } from "@repo/api/src/types/list-query-expression-schema";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";

export function createDocumentsListFixtureServer(
  initialRows: readonly DocumentWithProject[]
) {
  let rows = [...initialRows];
  const requests: URLSearchParams[] = [];
  const answer = (params: URLSearchParams): unknown => {
    requests.push(params);
    return answerDocumentsList(rows, params);
  };
  return {
    readKeysetPage: (query: string): ListPage<DocumentWithProject> => {
      const params = new URLSearchParams(query);
      requests.push(params);
      if (
        params.get("pageMode") !== ListPageMode.Keyset ||
        params.get("view") === ListPageView.Groups
      ) {
        throw new Error("documents list fixture: not a keyset page request");
      }
      return keysetPage(matchingRows(rows, params), params);
    },
    get: (path: string): Promise<unknown> =>
      Promise.resolve(answer(new URL(path, FIXTURE_ORIGIN).searchParams)),
    requests,
    setRows: (next: readonly DocumentWithProject[]) => {
      rows = [...next];
    },
  };
}

export type DocumentsListFixtureServer = ReturnType<
  typeof createDocumentsListFixtureServer
>;

const FIXTURE_ORIGIN = "https://api.test";
const DEFAULT_LIMIT = 25;

function answerDocumentsList(
  rows: readonly DocumentWithProject[],
  params: URLSearchParams
): unknown {
  const matching = matchingRows(rows, params);
  if (params.get("pageMode") !== ListPageMode.Keyset) {
    return offsetAnswer(matching, params, requestLimit(params));
  }
  if (params.get("view") === ListPageView.Groups) {
    return {
      groups: groupHeaders(matching, requireGroupField(params.get("groupBy"))),
      total: matching.length,
      pageInfo: pageInfo(params),
    };
  }
  return keysetPage(matching, params);
}

function matchingRows(
  rows: readonly DocumentWithProject[],
  params: URLSearchParams
): DocumentWithProject[] {
  refuseUnservedParams(params);
  const expression = readExpression(params);
  return ordered(
    rows.filter((row) => matchesScope(row, params, expression)),
    expression.sorts ?? []
  );
}

function keysetPage(
  matching: readonly DocumentWithProject[],
  params: URLSearchParams
): ListPage<DocumentWithProject> {
  const limit = requestLimit(params);
  const groupBy = params.get("groupBy");
  const groupKey = params.get("groupKey");
  const walked =
    groupKey === null
      ? matching
      : matching.filter(
          (row) =>
            (groupValue(row, requireGroupField(groupBy)) ??
              LIST_PAGE_EMPTY_GROUP_KEY) === groupKey
        );
  const start = Math.max(0, Number(params.get("cursor") ?? 0));
  const items = walked.slice(start, start + limit);
  const next = start + items.length;
  const hasMore = next < walked.length;
  return {
    items,
    hasMore,
    ...(hasMore ? { nextCursor: String(next) } : {}),
    ...(start === 0 ? { total: walked.length } : {}),
    pageInfo: pageInfo(params),
  };
}

function requestLimit(params: URLSearchParams): number {
  return Math.max(1, Number(params.get("limit") ?? DEFAULT_LIMIT));
}

function pageInfo(params: URLSearchParams): ListPageInfo {
  return {
    capability: LIST_PAGE_CAPABILITY,
    limit: requestLimit(params),
    now: "2026-11-10T00:00:00.000Z",
  };
}

function offsetAnswer(
  matching: readonly DocumentWithProject[],
  params: URLSearchParams,
  limit: number
): unknown {
  if (!params.has("limit")) {
    return matching;
  }
  const offset = Math.max(0, Number(params.get("offset") ?? 0));
  const items = matching.slice(offset, offset + limit);
  return {
    items,
    total: matching.length,
    limit,
    offset,
    hasMore: offset + items.length < matching.length,
    appliedTypes: params.getAll("types"),
  };
}

function readExpression(params: URLSearchParams): ListQueryExpression {
  const raw = params.get(LIST_QUERY_EXPRESSION_PARAM);
  if (raw === null) {
    return { version: 1 };
  }
  return listQueryExpressionSchema.parse(JSON.parse(raw));
}

function matchesScope(
  row: DocumentWithProject,
  params: URLSearchParams,
  expression: ListQueryExpression
): boolean {
  const types = params.getAll("types").flatMap((value) => value.split(","));
  if (types.length > 0 && !types.includes(row.type)) {
    return false;
  }
  const assigneeId = params.get("assigneeId");
  if (assigneeId !== null && row.assigneeId !== assigneeId) {
    return false;
  }
  return (expression.filters ?? []).every((clause) =>
    matchesClause(row, clause)
  );
}

function matchesClause(
  row: DocumentWithProject,
  clause: ListFilterClause
): boolean {
  if (clause.operator !== ListFilterOperator.IsAnyOf) {
    throw new Error(
      `documents list fixture: the ${clause.operator} filter is not served`
    );
  }
  if (
    clause.includeEmpty === true ||
    clause.values.map(String).includes(PRIORITY_UNSET_VALUE)
  ) {
    throw new Error(
      `documents list fixture: the empty value of ${clause.field} is not served`
    );
  }
  const value = groupValue(row, requireGroupField(clause.field));
  return value !== null && clause.values.map(String).includes(value);
}

function groupValue(row: DocumentWithProject, field: string): string | null {
  switch (field) {
    case DocumentListField.Owner:
      return row.assigneeId ?? null;
    case DocumentListField.Priority:
      return row.priority ?? null;
    case DocumentListField.Project:
      return row.projectId ?? null;
    default:
      throw new Error(
        `documents list fixture: the ${field} field is not served`
      );
  }
}

function requireGroupField(field: string | null): string {
  if (field === null) {
    throw new Error("documents list fixture: a grouped read names no field");
  }
  return field;
}

function groupHeaders(
  rows: readonly DocumentWithProject[],
  field: string
): ListGroupHeader[] {
  const groups = new Map<
    string | null,
    { count: number; label?: string; rank: SortKey["value"] }
  >();
  for (const row of rows) {
    const key = groupValue(row, field);
    const group = groups.get(key) ?? { count: 0, rank: null };
    group.count += 1;
    const rank = groupRank(row, field);
    if (
      rank.value !== null &&
      (group.rank === null ||
        compareKeys(rank, { ...rank, value: group.rank }) < 0)
    ) {
      group.rank = rank.value;
    }
    const label = field === DocumentListField.Owner ? ownerName(row) : null;
    if (key !== null && label !== null) {
      group.label = label;
    }
    groups.set(key, group);
  }
  const ordering = groupRank(rows[0], field).ordering;
  return [...groups]
    .sort(
      ([leftKey, left], [rightKey, right]) =>
        compareNullsLast(left.rank, right.rank, (a, b) =>
          compareKeys({ value: a, ordering }, { value: b, ordering })
        ) ||
        compareNullsLast(leftKey, rightKey, (a, b) =>
          compareListQueryText(a, b, ListQueryTextOrdering.CodeUnit)
        )
    )
    .map(([key, { count, label }]) =>
      key === null || label === undefined
        ? { key, count }
        : { key, count, label }
    );
}

function groupRank(
  row: DocumentWithProject | undefined,
  field: string
): SortKey {
  switch (field) {
    case DocumentListField.Owner:
      return {
        value: row ? assigneeDisplayName(row) : null,
        ordering:
          ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Assignee],
      };
    case DocumentListField.Priority:
      return { value: row ? priorityRankOrNull(row.priority ?? null) : null };
    case DocumentListField.Project:
      return {
        value: row?.project?.name ?? null,
        ordering: ListQueryTextOrdering.Collated,
      };
    default:
      throw new Error(
        `documents list fixture: the ${field} field is not served`
      );
  }
}

function assigneeDisplayName(row: DocumentWithProject): string | null {
  const { assignee } = row;
  if (!(row.assigneeId && assignee)) {
    return null;
  }
  const name = [assignee.firstName, assignee.lastName]
    .filter((part) => part !== null && part !== undefined)
    .join(" ")
    .trim();
  return name || (assignee.email ?? null);
}

function ownerName(row: DocumentWithProject): string | null {
  return assigneeDisplayName(row) || null;
}

type SortKey = {
  value: string | number | null;
  ordering?: ListQueryTextOrdering;
};

function sortKey(row: DocumentWithProject, field: string): SortKey {
  switch (field) {
    case DocumentListField.Title:
      return {
        value: row.title,
        ordering: ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Title],
      };
    case DocumentListField.Slug:
      return {
        value: row.slug ? row.slug : null,
        ordering: ASSIGNED_TREE_SORT_TEXT_ORDERING[AssignedTreeSortKey.Slug],
      };
    case DocumentListField.Updated:
      return { value: new Date(row.updatedAt).getTime() };
    case DocumentListField.Created:
      return { value: new Date(row.createdAt).getTime() };
    case DocumentListField.Priority:
      return { value: priorityRankOrNull(row.priority ?? null) };
    default:
      throw new Error(
        `documents list fixture: the ${field} sort is not served`
      );
  }
}

function compareKeys(left: SortKey, right: SortKey): number {
  if (typeof left.value === "number" && typeof right.value === "number") {
    return left.value - right.value;
  }
  return compareListQueryText(
    String(left.value),
    String(right.value),
    left.ordering ?? ListQueryTextOrdering.Collated
  );
}

function compareNullsLast<T>(
  left: T | null,
  right: T | null,
  compare: (a: T, b: T) => number
): number {
  if (left === null || right === null) {
    return Number(left === null) - Number(right === null);
  }
  return compare(left, right);
}

function refuseUnservedParams(params: URLSearchParams): void {
  for (const name of params.keys()) {
    if (!SERVED_PARAMS.has(name)) {
      throw new Error(
        `documents list fixture: the ${name} param is not served`
      );
    }
  }
}

const SERVED_PARAMS: ReadonlySet<string> = new Set([
  "assigneeId",
  "cursor",
  "groupBy",
  "groupKey",
  "includeAggregates",
  "includeTotal",
  "limit",
  LIST_QUERY_EXPRESSION_PARAM,
  "offset",
  "pageMode",
  "types",
  "view",
]);

function ordered(
  rows: readonly DocumentWithProject[],
  sorts: readonly ListSortRule[]
): DocumentWithProject[] {
  return [...rows].sort((left, right) => {
    for (const rule of sorts) {
      const compared = compareByRule(left, right, rule);
      if (compared !== 0) {
        return compared;
      }
    }
    const created =
      new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime();
    return created === 0 ? right.id.localeCompare(left.id) : created;
  });
}

function compareByRule(
  left: DocumentWithProject,
  right: DocumentWithProject,
  rule: ListSortRule
): number {
  const a = sortKey(left, rule.field);
  const b = sortKey(right, rule.field);
  if (a.value === null || b.value === null) {
    return Number(a.value === null) - Number(b.value === null);
  }
  const compared = compareKeys(a, b);
  return rule.direction === ListSortDirection.Desc ? -compared : compared;
}
