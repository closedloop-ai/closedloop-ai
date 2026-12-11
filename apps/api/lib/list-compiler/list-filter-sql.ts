import {
  type ListFilterClause,
  ListFilterOperator,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { anchorListQueryWindowBound } from "@repo/api/src/types/list-query-ordering-semantics";
import { Prisma } from "@repo/database";
import type { ListFilterResult } from "./list-definition";
import { isPgInstantText } from "./list-instant";

export function refusedListOperator(
  clause: ListFilterClause
): ListFilterResult {
  return {
    ok: false,
    refused: {
      code: ListQueryRefusal.UnsupportedOperator,
      details: { field: clause.field, operator: clause.operator },
    },
  };
}

export function listAnyOfFilter(
  clause: ListFilterClause,
  build: (values: string[]) => Prisma.Sql
): ListFilterResult {
  if (clause.operator !== ListFilterOperator.IsAnyOf) {
    return refusedListOperator(clause);
  }
  return { ok: true, sql: build([...new Set(clause.values.map(String))]) };
}

export function listNullableIdFilter(
  clause: ListFilterClause,
  column: Prisma.Sql
): ListFilterResult {
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf: {
      const ids = [...new Set(clause.values.map(String))];
      const arms = [Prisma.sql`${column} = ANY(${ids}::uuid[])`];
      if (clause.includeEmpty === true) {
        arms.push(Prisma.sql`${column} IS NULL`);
      }
      return { ok: true, sql: Prisma.sql`(${Prisma.join(arms, " OR ")})` };
    }
    case ListFilterOperator.IsEmpty:
      return { ok: true, sql: Prisma.sql`${column} IS NULL` };
    case ListFilterOperator.IsNotEmpty:
      return { ok: true, sql: Prisma.sql`${column} IS NOT NULL` };
    default:
      return refusedListOperator(clause);
  }
}

export function listRelationFilter(
  clause: ListFilterClause,
  relation: (ids: string[] | undefined) => Prisma.Sql
): ListFilterResult {
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf: {
      const ids = [...new Set(clause.values.map(String))];
      const arms = [relation(ids)];
      if (clause.includeEmpty === true) {
        arms.push(Prisma.sql`NOT ${relation(undefined)}`);
      }
      return { ok: true, sql: Prisma.sql`(${Prisma.join(arms, " OR ")})` };
    }
    case ListFilterOperator.IsEmpty:
      return { ok: true, sql: Prisma.sql`NOT ${relation(undefined)}` };
    case ListFilterOperator.IsNotEmpty:
      return { ok: true, sql: relation(undefined) };
    default:
      return refusedListOperator(clause);
  }
}

export function listTimestampRangeFilter(
  clause: ListFilterClause,
  column: Prisma.Sql
): ListFilterResult {
  if (clause.operator !== ListFilterOperator.IsBetween) {
    return refusedListOperator(clause);
  }
  const min = clause.min === undefined ? undefined : anchoredBound(clause.min);
  const max = clause.max === undefined ? undefined : anchoredBound(clause.max);
  if (min === null || max === null) {
    return {
      ok: false,
      refused: {
        code: ListQueryRefusal.Malformed,
        details: { field: clause.field, operator: clause.operator },
      },
    };
  }
  const bounds: Prisma.Sql[] = [];
  if (min !== undefined) {
    bounds.push(Prisma.sql`${column} >= ${utcInstantSql(min)}`);
  }
  if (max !== undefined) {
    bounds.push(Prisma.sql`${column} <= ${utcInstantSql(max)}`);
  }
  return {
    ok: true,
    sql: bounds.length === 0 ? Prisma.sql`TRUE` : Prisma.join(bounds, " AND "),
  };
}

function anchoredBound(bound: string | number): string | null {
  const anchored = String(anchorListQueryWindowBound(String(bound)));
  return isPgInstantText(anchored) ? anchored : null;
}

function utcInstantSql(anchored: string): Prisma.Sql {
  return Prisma.sql`(${anchored}::timestamptz AT TIME ZONE 'UTC')`;
}
