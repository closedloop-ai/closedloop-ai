import { resolveSessionQuality } from "@repo/api/src/agent-session-filters";
import type { CanonicalAgentSessionListItem } from "@repo/api/src/types/agent-session-list-contract";
import {
  type ListPage,
  type ListPageGroups,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListQueryExpression,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import { Prisma, withDb } from "@repo/database";
import { isFeatureFlagEnabledForAnyIdentity } from "@/lib/feature-flag-identity";
import { ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import {
  listGroupIdentity,
  listGroupRequest,
} from "@/lib/list-compiler/list-group-request";
import { listQueryIdentity } from "@/lib/list-compiler/list-keyset-cursor";
import {
  LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS,
  type ListReadRefused,
  type RunListReadInput,
  runListGroups,
  runListPage,
} from "@/lib/list-compiler/run-list-page";
import { recordRequestListQueryExecution } from "@/lib/observability/request-span-attribution";
import type { AgentSessionKeysetQuery } from "../session-list-keyset-validators";
import {
  type AgentSessionListRecord,
  agentSessionListSelectForOrganization,
  type SessionListInput,
} from "./records";
import {
  compileSessionList,
  resolveComponentSessionIds,
  sessionListScopeOf,
  sortedSessionListExpression,
} from "./session-list-compile";
import { resolveSessionListCustomFieldGroups } from "./session-list-custom-field-groups";
import {
  SESSION_LIST_ID,
  SESSION_STATUS_RAW_ORDERING,
  SESSION_STATUS_ROOT_FIRST_ORDERING,
  SESSION_STATUS_SORT_ORDERING_NAME,
  type SessionListScope,
  type SessionStatusOrdering,
  sessionListDefinition,
} from "./session-list-definition";
import { SESSION_PRIORITY_ORDERING_NAME } from "./session-list-field-sql";
import { projectSessionListItems } from "./session-list-items";
import {
  type SessionListRequest,
  sessionListLegacyRequest,
  withIdleQuality,
} from "./session-list-legacy-request";

export type SessionListOffsetPage = {
  items: AgentSessionListRecord[];
  total: number;
  idleCount: number;
};

export async function readSessionListOffsetPage(
  input: SessionListInput,
  window: { offset: number; limit: number }
): Promise<SessionListOffsetPage> {
  const { filters } = input;
  const request = sessionListLegacyRequest(filters, {
    ...sessionListScopeOf(input, filters),
    statusOrdering: SESSION_STATUS_RAW_ORDERING,
  });
  const componentSessionIds = await resolveComponentSessionIds(
    input.organizationId,
    filters.componentSlug
  );
  const now = new Date();
  recordRequestListQueryExecution(ListQueryExecution.DatabasePage);
  const compiled = compileSessionList(request, now, componentSessionIds);
  const idle =
    resolveSessionQuality(filters.quality) === "substantive"
      ? compileSessionList(
          { ...request, expression: withIdleQuality(request.expression) },
          now,
          componentSessionIds
        )
      : null;
  return await withDb.tx(
    async () => {
      const ids = await queryIds(
        compiled.offsetPageSql({ skip: window.offset, take: window.limit })
      );
      const total = await queryCount(compiled.countSql);
      const idleCount = idle ? await queryCount(idle.countSql) : 0;
      const items = await hydrateSessionListRecords(input.organizationId, ids);
      return { items, total, idleCount };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      timeout: LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS,
    }
  );
}

export type SessionListKeysetResult =
  | { ok: true; body: ListPage<CanonicalAgentSessionListItem> }
  | { ok: false; refused: ListReadRefused };

export type SessionListKeysetGroupsResult =
  | { ok: true; body: ListPageGroups }
  | { ok: false; refused: ListReadRefused };

export async function readSessionListKeyset(
  query: AgentSessionKeysetQuery,
  input: Omit<SessionListInput, "filters">
): Promise<SessionListKeysetResult> {
  const read = await runListPage<AgentSessionListRecord>({
    ...(await sessionListKeysetRead(query, input)),
    cursor: query.cursor,
    includeAggregates: query.includeAggregates,
    aggregateTimeoutMs:
      query.groupBy === undefined
        ? SESSION_FIRST_PAGE_SNAPSHOT_TIMEOUT_MS
        : undefined,
    hydrate: (ids) => hydrateSessionListRecords(input.organizationId, ids),
  });
  if (!read.ok) {
    return read;
  }
  const items = await projectSessionListItems(input, read.page.items);
  return { ok: true, body: { ...read.page, items } };
}

export async function readSessionListKeysetGroups(
  query: AgentSessionKeysetQuery,
  input: Omit<SessionListInput, "filters">
): Promise<SessionListKeysetGroupsResult> {
  const read = await runListGroups(await sessionListKeysetRead(query, input));
  return read.ok ? { ok: true, body: read.groups } : read;
}

async function sessionListKeysetRead(
  query: AgentSessionKeysetQuery,
  input: Omit<SessionListInput, "filters">
): Promise<RunListReadInput> {
  const expression: ListQueryExpression = query.listQuery ?? {
    version: LIST_QUERY_EXPRESSION_VERSION,
  };
  const scope: SessionListScope = {
    ...sessionListScopeOf(input, query),
    statusOrdering: await resolveSessionStatusOrdering(
      input,
      query.view === ListPageView.Groups
        ? [query.groupBy, query.secondaryGroupBy]
        : []
    ),
  };
  const request: SessionListRequest = {
    scope,
    expression,
    ...(query.search === undefined ? {} : { search: query.search }),
  };
  const componentSessionIds = await resolveComponentSessionIds(
    input.organizationId,
    query.componentSlug
  );
  return {
    identity: listQueryIdentity({
      listId: SESSION_LIST_ID,
      scope: sessionListIdentityScope(scope, expression.sorts),
      expression,
      search: query.search,
      ...listGroupIdentity(query),
    }),
    request: {
      expression: sortedSessionListExpression(request),
      search: request.search,
      limit: query.limit,
      ...listGroupRequest(query),
    },
    buildDefinition: async (now) => {
      const custom = await resolveSessionListCustomFieldGroups(
        [query.groupBy, query.secondaryGroupBy],
        input.organizationId
      );
      if (!custom.ok) {
        return custom;
      }
      return {
        ok: true,
        definition: sessionListDefinition(scope, now, {
          componentSessionIds,
          customFieldGroups: custom.fields,
        }),
      };
    },
  };
}

async function resolveSessionStatusOrdering(
  input: Pick<SessionListInput, "viewerId" | "clerkUserId">,
  headerFields: readonly (string | undefined)[]
): Promise<SessionStatusOrdering> {
  if (!(input.viewerId && headerFields.includes(SessionListField.Status))) {
    return SESSION_STATUS_RAW_ORDERING;
  }
  const rootFirst = await isFeatureFlagEnabledForAnyIdentity(
    ARTIFACT_STATUS_ROOT_ORDER_SERVER_FLAG,
    { userId: input.viewerId, clerkUserId: input.clerkUserId },
    "sessions.status-ordering.flag-evaluation-failed"
  );
  return rootFirst
    ? SESSION_STATUS_ROOT_FIRST_ORDERING
    : SESSION_STATUS_RAW_ORDERING;
}

async function queryIds(sql: Prisma.Sql): Promise<string[]> {
  const rows = await withDb((db) => db.$queryRaw<{ id: string }[]>(sql));
  return rows.map((row) => row.id);
}

async function queryCount(sql: Prisma.Sql): Promise<number> {
  const [row] = await withDb((db) => db.$queryRaw<{ total: number }[]>(sql));
  return Number(row?.total ?? 0);
}

async function hydrateSessionListRecords(
  organizationId: string,
  ids: readonly string[]
): Promise<AgentSessionListRecord[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        artifactId: { in: [...ids] },
        artifact: { is: { organizationId } },
      },
      select: agentSessionListSelectForOrganization(organizationId),
    })
  );
  const byId = new Map(rows.map((row) => [row.artifactId, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

function sessionListIdentityScope(
  scope: SessionListScope,
  sorts: readonly ListSortRule[] | undefined
): Record<string, unknown> {
  const sortsBy = (field: SessionListField) =>
    sorts?.some((rule) => rule.field === field) ?? false;
  return {
    ...scope,
    statusOrdering: scope.statusOrdering.name,
    ...(sortsBy(SessionListField.Priority)
      ? { priorityOrdering: SESSION_PRIORITY_ORDERING_NAME }
      : {}),
    ...(sortsBy(SessionListField.Status)
      ? { statusSortOrdering: SESSION_STATUS_SORT_ORDERING_NAME }
      : {}),
  };
}

const SESSION_FIRST_PAGE_SNAPSHOT_TIMEOUT_MS = 55_000;
