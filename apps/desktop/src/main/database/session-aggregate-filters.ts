import { splitPriorityFilter } from "@repo/api/src/types/priority-filter";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../../shared/session-date-window-contract.js";
import { UNKNOWN_HARNESS_BUCKET } from "../../shared/shared-agent-sessions-contract.js";
import {
  type AgentSessionCountFilters,
  type AgentSessionUsageAggregateFilters,
  type SessionListCursorFacets,
  type SessionListCursorPageRequest,
  SessionListCursorSortKey,
} from "../agent-sync/agent-session-read-model.js";
import { sessionDateWindowTsExpr } from "../agent-sync/session-date-window.js";
import {
  canonicalSharedStatus,
  TERMINAL_SHARED_STATUSES,
} from "../session/session-status-filter-match.js";
import {
  BRANCH_WRITE_METHOD_VALUES,
  REPOSITORY_PAIR_KEY_EXPR,
} from "./db-constants.js";
import { escapeSqliteLikePattern } from "./db-helpers.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { countSqliteSessions } from "./session-count.js";
import { sessionQualitySqlPredicate } from "./session-quality-sql.js";
import { canonicalRankingKeySql } from "./session-timestamp-form.js";
import { assertValidSessionWorkOperands } from "./session-work-operand-validation.js";

export function buildUsageFilterClause(
  filters: AgentSessionUsageAggregateFilters
): {
  clause: string;
  params: unknown[];
} {
  const { conditions, params } = buildUsageFilterConditions(filters);
  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

export function countSqliteSessionsForFilters(
  prisma: DesktopPrisma,
  filters: AgentSessionCountFilters
): Promise<number> {
  const { clause, params } = buildSessionCountFilterClause(filters);
  if (!filters.quality || filters.quality === "all") {
    return prisma.read((reader) => countSqliteSessions(reader, clause, params));
  }
  const validation = buildSessionCountFilterClause({
    ...filters,
    quality: "all",
  });
  return prisma.read((reader) =>
    reader.$transaction(async (snapshot) => {
      await assertValidSessionWorkOperands(
        snapshot,
        validation.clause,
        validation.params
      );
      return countSqliteSessions(snapshot, clause, params);
    })
  );
}

function buildUsageFilterConditions(
  filters: AgentSessionUsageAggregateFilters
): {
  conditions: string[];
  params: unknown[];
} {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const placeholder = () => `$${params.length + 1}`;

  const windowTs = sessionDateWindowTsExpr(
    filters.dateWindowField ?? SESSIONS_SURFACE_DATE_WINDOW_FIELD
  );
  if (filters.componentSessionIds !== undefined) {
    conditions.push(`s.id IN (SELECT value FROM json_each(${placeholder()}))`);
    params.push(JSON.stringify(filters.componentSessionIds));
  }

  const qualityPredicate = sessionQualitySqlPredicate(filters.quality ?? "all");
  if (qualityPredicate) {
    conditions.push(qualityPredicate);
  }

  if (filters.repositoryPairKeys !== undefined) {
    conditions.push(
      `${REPOSITORY_PAIR_KEY_EXPR} IN (SELECT value FROM json_each(${placeholder()}))`
    );
    params.push(JSON.stringify(filters.repositoryPairKeys));
  }

  const hasHarnessFacet = pushAggregateValueFacet(
    filters.harnesses,
    "s.harness",
    conditions,
    params
  );
  if (!hasHarnessFacet && filters.harness) {
    conditions.push(`s.harness = ${placeholder()}`);
    params.push(filters.harness);
  }
  pushAggregateValueFacet(filters.models, "s.model", conditions, params);
  if (filters.userIds && filters.userIds.length > 0) {
    const userPlaceholders: string[] = [];
    for (const userId of filters.userIds) {
      userPlaceholders.push(placeholder());
      params.push(userId);
    }
    conditions.push(`s.user_id IN (${userPlaceholders.join(", ")})`);
  } else if (filters.userId) {
    conditions.push(`s.user_id = ${placeholder()}`);
    params.push(filters.userId);
  }
  if (filters.startDate) {
    conditions.push(`${windowTs} >= ${placeholder()}`);
    params.push(filters.startDate.toISOString());
  }
  if (filters.endDate) {
    conditions.push(`${windowTs} <= ${placeholder()}`);
    params.push(filters.endDate.toISOString());
  }
  const statuses =
    filters.statuses && filters.statuses.length > 0 ? filters.statuses : [];
  if (statuses.length === 0 && filters.status) {
    statuses.push(filters.status);
  }
  if (statuses.length > 0) {
    const statusPredicates = statuses.map((status) =>
      buildUsageStatusPredicate(status, placeholder, params)
    );
    conditions.push(`(${statusPredicates.join(" OR ")})`);
  }

  return { conditions, params };
}

function buildSessionCountFilterClause(filters: AgentSessionCountFilters): {
  clause: string;
  params: unknown[];
} {
  const { conditions, params } = buildUsageFilterConditions(filters);
  if (filters.completedAfter) {
    conditions.push(
      `julianday(s.ended_at) >= julianday($${params.length + 1})`
    );
    params.push(filters.completedAfter);
  }
  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

function buildUsageStatusPredicate(
  status: string,
  placeholder: () => string,
  params: unknown[]
): string {
  const canonical = "lower(s.status)";
  const terminalList = [...TERMINAL_SHARED_STATUSES]
    .map((value) => `'${value}'`)
    .join(", ");
  const awaiting = `(${canonical} NOT IN (${terminalList}) AND s.awaiting_input_since IS NOT NULL)`;
  const displaysAsWaiting = `(${awaiting} AND s.ended_at IS NULL)`;
  const normalized = canonicalSharedStatus(status);
  if (normalized === SESSION_STATUS.ACTIVE) {
    return `(${canonical} = '${SESSION_STATUS.ACTIVE}')`;
  }
  if (normalized === SESSION_STATUS.INACTIVE) {
    return `(${canonical} = '${SESSION_STATUS.INACTIVE}')`;
  }
  const nextPlaceholder = placeholder();
  params.push(normalized);
  return buildStoredStatusMatchSql(
    `${canonical} = ${nextPlaceholder}`,
    displaysAsWaiting
  );
}

function buildStoredStatusMatchSql(
  equality: string,
  displaysAsWaiting: string
): string {
  return `(${equality} AND NOT ${displaysAsWaiting})`;
}

export function buildListCursorFilterClause(
  request: Pick<
    SessionListCursorPageRequest,
    | "startDate"
    | "endDate"
    | "search"
    | "statuses"
    | "userIds"
    | "harness"
    | "harnesses"
    | "models"
    | "priorities"
    | "componentSessionIds"
    | "quality"
  > & {
    repositoryPairKeys?: readonly string[];
    searchMatchPairKeys?: readonly string[];
    searchFallbackSessionIds?: readonly string[];
  }
): {
  clause: string;
  params: unknown[];
} {
  const conditions: string[] = [];
  const params: unknown[] = [];
  const placeholder = () => `$${params.length + 1}`;
  const windowTs = sessionDateWindowTsExpr(SESSIONS_SURFACE_DATE_WINDOW_FIELD);
  if (request.componentSessionIds !== undefined) {
    conditions.push(`s.id IN (SELECT value FROM json_each(${placeholder()}))`);
    params.push(JSON.stringify(request.componentSessionIds));
  }

  const qualityPredicate = sessionQualitySqlPredicate(request.quality ?? "all");
  if (qualityPredicate) {
    conditions.push(qualityPredicate);
  }
  if (request.repositoryPairKeys !== undefined) {
    conditions.push(
      `${REPOSITORY_PAIR_KEY_EXPR} IN (SELECT value FROM json_each(${placeholder()}))`
    );
    params.push(JSON.stringify(request.repositoryPairKeys));
  }

  if (request.startDate) {
    conditions.push(`${windowTs} >= ${placeholder()}`);
    params.push(request.startDate.toISOString());
  }
  if (request.endDate) {
    conditions.push(`${windowTs} <= ${placeholder()}`);
    params.push(request.endDate.toISOString());
  }
  if (request.statuses && request.statuses.length > 0) {
    const statusPredicates = request.statuses.map((status) =>
      buildUsageStatusPredicate(status, placeholder, params)
    );
    conditions.push(`(${statusPredicates.join(" OR ")})`);
  }
  pushListFacetConditions(request, conditions, params);
  if (request.search) {
    const searchPlaceholder = placeholder();
    params.push(`%${escapeSqliteLikePattern(request.search.toLowerCase())}%`);
    const pairPlaceholder = placeholder();
    params.push(JSON.stringify(request.searchMatchPairKeys ?? []));
    const fallbackPlaceholder = placeholder();
    params.push(JSON.stringify(request.searchFallbackSessionIds ?? []));
    const branchMethodPlaceholders = BRANCH_WRITE_METHOD_VALUES.map(
      (method) => {
        const methodPlaceholder = placeholder();
        params.push(method);
        return methodPlaceholder;
      }
    );

    conditions.push(`
      (
        LOWER(COALESCE(s.name, '')) LIKE ${searchPlaceholder} ESCAPE '\\'
        OR LOWER(s.id) LIKE ${searchPlaceholder} ESCAPE '\\'
        OR LOWER(COALESCE(s.harness, '')) LIKE ${searchPlaceholder} ESCAPE '\\'
        OR LOWER(COALESCE(s.cwd, '')) LIKE ${searchPlaceholder} ESCAPE '\\'
        OR ${REPOSITORY_PAIR_KEY_EXPR} IN (SELECT value FROM json_each(${pairPlaceholder}))
        OR s.id IN (SELECT value FROM json_each(${fallbackPlaceholder}))
        OR LOWER(COALESCE((
          SELECT a.branch_name
          FROM session_artifact_links sal
          JOIN artifacts a ON a.id = sal.artifact_id
          WHERE sal.session_id = s.id
            AND a.kind = 'branch'
            AND a.branch_name IS NOT NULL AND a.branch_name <> ''
            AND sal.method IN (${branchMethodPlaceholders.join(", ")})
          ORDER BY ${canonicalRankingKeySql("sal.observed_at")} DESC,
                   ${canonicalRankingKeySql("sal.created_at")} ASC, sal.id ASC
          LIMIT 1
        ), '')) LIKE ${searchPlaceholder} ESCAPE '\\'
      )
    `);
  }

  return {
    clause: conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
    params,
  };
}

function pushListFacetConditions(
  request: SessionListCursorFacets,
  conditions: string[],
  params: unknown[]
): void {
  const placeholder = () => `$${params.length + 1}`;
  const inList = (column: string, values: readonly string[]): string => {
    const marks = values.map((value) => {
      const mark = placeholder();
      params.push(value);
      return mark;
    });
    return `${column} IN (${marks.join(", ")})`;
  };
  if (request.userIds && request.userIds.length > 0) {
    conditions.push(inList("s.user_id", request.userIds));
  }
  if (request.harnesses && request.harnesses.length > 0) {
    conditions.push(
      nullableFacetCondition("s.harness", request.harnesses, inList)
    );
  } else if (request.harness) {
    conditions.push(`s.harness = ${placeholder()}`);
    params.push(request.harness);
  }
  if (request.models && request.models.length > 0) {
    conditions.push(nullableFacetCondition("s.model", request.models, inList));
  }
  if (request.priorities && request.priorities.length > 0) {
    const { members, includesUnset } = splitPriorityFilter(request.priorities);
    const arms = [
      ...(members.length > 0 ? [inList("s.priority", members)] : []),
      ...(includesUnset ? ["s.priority IS NULL"] : []),
    ];
    conditions.push(arms.length > 0 ? `(${arms.join(" OR ")})` : "0");
  }
}

function nullableFacetCondition(
  column: string,
  values: readonly string[],
  inList: (column: string, values: readonly string[]) => string
): string {
  const inValues = inList(column, values);
  return values.includes(UNKNOWN_HARNESS_BUCKET)
    ? `(${inValues} OR ${column} IS NULL)`
    : inValues;
}

function pushAggregateValueFacet(
  values: readonly string[] | undefined,
  column: string,
  conditions: string[],
  params: unknown[]
): boolean {
  if (!values || values.length === 0) {
    return false;
  }
  const marks = values.map((value) => {
    params.push(value);
    return `$${params.length}`;
  });
  conditions.push(
    nullableFacetCondition(
      column,
      values,
      (name) => `${name} IN (${marks.join(", ")})`
    )
  );
  return true;
}

export function listCursorPageSortExpression(
  sortBy: SessionListCursorSortKey
): string {
  return LIST_CURSOR_PAGE_SORT_EXPRESSIONS[sortBy];
}

const LIST_CURSOR_PAGE_SORT_EXPRESSIONS: Record<
  SessionListCursorSortKey,
  string
> = {
  [SessionListCursorSortKey.LastActivity]: "sort_last_activity_at",
  [SessionListCursorSortKey.Started]: "sort_started_at",
  [SessionListCursorSortKey.Updated]: "updated_at",
};

export function listCursorPageSortSql(
  sortBy: SessionListCursorSortKey,
  direction: "ASC" | "DESC",
  hydratedTies = false
): { source: string; orderBy: string } {
  const source =
    sortBy === SessionListCursorSortKey.LastActivity && !hydratedTies
      ? `sessions s INDEXED BY ${LAST_ACTIVITY_SORT_INDEX}`
      : "sessions s";
  return {
    source,
    orderBy: `${listCursorPageSortExpression(sortBy)} ${direction}, ${hydratedTies ? hydratedTieOrder(sortBy) : `${lastActivityTieNarrowing(sortBy, "tie_started_at")}id DESC`}`,
  };
}

function hydratedTieOrder(sortBy: SessionListCursorSortKey): string {
  return sortBy === SessionListCursorSortKey.Updated
    ? "id DESC"
    : "updated_at DESC, id DESC";
}

export function lastActivityTieNarrowing(
  sortBy: SessionListCursorSortKey | undefined,
  startedAtColumn: string
): string {
  return sortBy === SessionListCursorSortKey.LastActivity
    ? `${startedAtColumn} DESC, `
    : "";
}

const LAST_ACTIVITY_SORT_INDEX = "idx_sessions_last_activity_started";
