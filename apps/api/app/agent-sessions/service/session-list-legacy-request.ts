import { resolveSessionQuality } from "@repo/api/src/agent-session-filters";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import type {
  AgentSessionListQuery,
  AgentSessionUsageQuery,
} from "../validators";
import { SESSIONS_SURFACE_DATE_FIELD } from "./session-date-field";
import type { SessionListScope } from "./session-list-definition";
import { resolveSessionSortRules } from "./session-sort-rules";

export type SessionListRequest = {
  scope: SessionListScope;
  expression: ListQueryExpression;
  search?: string;
};

export function sessionListLegacyRequest(
  filters: AgentSessionListQuery,
  scope: SessionListScope
): SessionListRequest {
  const { clauses, search } = sessionListLegacyFilterClauses(filters);
  return {
    scope,
    expression: {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: clauses,
      sorts: legacySessionListSorts(filters),
    },
    ...(search ? { search } : {}),
  };
}

export function sessionListLegacyFilterClauses(
  filters: AgentSessionListQuery | AgentSessionUsageQuery
): { clauses: ListFilterClause[]; search: string | undefined } {
  const clauses: ListFilterClause[] = [];
  const anyOf = (field: SessionListField, values: readonly string[]) => {
    if (values.length > 0) {
      clauses.push({
        field,
        operator: ListFilterOperator.IsAnyOf,
        values: [...values],
      });
    }
  };
  anyOf(SessionListField.User, filters.userIds ?? []);
  anyOf(
    SessionListField.Status,
    singleOrMany(filters.statuses, filters.status)
  );
  anyOf(SessionListField.Repo, filters.repositories ?? []);
  anyOf(
    SessionListField.Harness,
    singleOrMany(filters.harnesses, filters.harness)
  );
  anyOf(SessionListField.Model, filters.models ?? []);
  anyOf(SessionListField.Autonomy, filters.autonomyTiers ?? []);
  anyOf(SessionListField.Cost, filters.costBuckets ?? []);
  anyOf(SessionListField.ChangePresence, filters.changePresence ?? []);
  anyOf(SessionListField.PrAssociation, filters.prAssociation ?? []);
  anyOf(SessionListField.Priority, filters.priorities ?? []);
  anyOf(SessionListField.ProjectIds, filters.projectIds ?? []);
  const quality = resolveSessionQuality(filters.quality);
  if (quality !== "all") {
    anyOf(SessionListField.Quality, [quality]);
  }
  if (filters.startDate || filters.endDate) {
    clauses.push({
      field: SURFACE_DATE_LIST_FIELD[SESSIONS_SURFACE_DATE_FIELD],
      operator: ListFilterOperator.IsBetween,
      ...(filters.startDate
        ? { min: new Date(filters.startDate).toISOString() }
        : {}),
      ...(filters.endDate
        ? { max: new Date(filters.endDate).toISOString() }
        : {}),
    });
  }
  const search = filters.search?.trim();
  return { clauses, search: search || undefined };
}

export function withIdleQuality(
  expression: ListQueryExpression
): ListQueryExpression {
  return {
    ...expression,
    filters: [
      ...(expression.filters ?? []).filter(
        (clause) => clause.field !== SessionListField.Quality
      ),
      {
        field: SessionListField.Quality,
        operator: ListFilterOperator.IsAnyOf,
        values: ["idle"],
      },
    ],
  };
}

export function legacySessionListSorts(
  filters: AgentSessionListQuery
): ListSortRule[] {
  return resolveSessionSortRules(filters).map((rule) => ({
    field: rule.column,
    direction: rule.dir,
  }));
}

const SURFACE_DATE_LIST_FIELD = {
  lastActivityAt: SessionListField.LastActivity,
} as const satisfies Record<
  typeof SESSIONS_SURFACE_DATE_FIELD,
  SessionListField
>;

function singleOrMany(
  many: readonly string[] | undefined,
  single: string | undefined
): readonly string[] {
  if (many && many.length > 0) {
    return many;
  }
  return single ? [single] : [];
}
