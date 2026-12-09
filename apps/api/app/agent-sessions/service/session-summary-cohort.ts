import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
} from "@repo/api/src/types/list-query-expression";
import type { SessionListField } from "@repo/api/src/types/list-query-fields";
import { Prisma } from "@repo/database";
import type { SessionPopulation } from "@/lib/session-pr-links-sql";
import type { SessionUsageInput } from "./records";
import {
  compileSessionList,
  resolveComponentSessionIds,
  sessionListScopeOf,
} from "./session-list-compile";
import { SESSION_STATUS_RAW_ORDERING } from "./session-list-definition";
import { sessionListLegacyFilterClauses } from "./session-list-legacy-request";

export type SessionSummaryCohort = {
  fromSql: Prisma.Sql;
  whereSql: Prisma.Sql;
  idSql: Prisma.Sql;
};

export type SessionSummaryCohorts = {
  cohort: SessionSummaryCohort;
  excluding: (field: SessionListField) => SessionSummaryCohort;
};

export async function compileSessionSummaryCohorts(
  input: SessionUsageInput
): Promise<SessionSummaryCohorts> {
  const { filters } = input;
  const scope = {
    ...sessionListScopeOf(input, filters),
    statusOrdering: SESSION_STATUS_RAW_ORDERING,
  };
  const { clauses, search } = sessionListLegacyFilterClauses(filters);
  const componentSessionIds = await resolveComponentSessionIds(
    input.organizationId,
    filters.componentSlug
  );
  const now = new Date();
  const compile = (kept: readonly ListFilterClause[]): SessionSummaryCohort => {
    const compiled = compileSessionList(
      {
        scope,
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [...kept],
        },
        ...(search ? { search } : {}),
      },
      now,
      componentSessionIds
    );
    return {
      fromSql: compiled.fromSql,
      whereSql: compiled.whereSql,
      idSql: compiled.idSql,
    };
  };
  const cohort = compile(clauses);
  return {
    cohort,
    excluding: (field) =>
      clauses.some((clause) => clause.field === field)
        ? compile(clauses.filter((clause) => clause.field !== field))
        : cohort,
  };
}

export function sessionSummaryCohortRecords(
  cohort: SessionSummaryCohort
): SessionPopulation {
  return {
    containsSql: (sessionId) => Prisma.sql`EXISTS (
      SELECT 1
      FROM (VALUES (${sessionId})) AS probe(artifact_id),
        session_detail r,
        ${cohort.fromSql}
      WHERE r.artifact_id = probe.artifact_id
        AND sd.artifact_id = COALESCE(r.canonical_copy_id, r.artifact_id)
        AND ${cohort.whereSql}
    )`,
  };
}

export function sessionSummaryCohortRecordRows(
  organizationId: string,
  cohort: SessionSummaryCohort
): SessionSummaryCohort {
  const idSql = Prisma.sql`
    SELECT c.id FROM (${cohort.idSql}) c
    UNION ALL
    SELECT r.artifact_id AS id
    FROM session_detail r
    WHERE r.organization_id = ${organizationId}::uuid
      AND r.canonical_copy_id IN (SELECT c.id FROM (${cohort.idSql}) c)`;
  return {
    fromSql: Prisma.sql`session_detail sd`,
    whereSql: Prisma.sql`sd.organization_id = ${organizationId}::uuid
      AND sd.artifact_id IN (${idSql})`,
    idSql,
  };
}
