import {
  type ListFilterClause,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import {
  PRIORITY_FILTER_VALUES,
  type PriorityFilterValue,
  splitPriorityFilter,
} from "@repo/api/src/types/priority-filter";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { Prisma } from "@repo/database";
import type { ListFilterResult } from "@/lib/list-compiler/list-definition";
import { refusedListOperator } from "@/lib/list-compiler/list-filter-sql";

export function anyOfFilter(
  clause: ListFilterClause,
  build: (values: string[]) => Prisma.Sql,
  emptyToken?: string
): ListFilterResult {
  if (clause.operator === ListFilterOperator.IsAnyOf) {
    const values = new Set(clause.values.map(String));
    if (clause.includeEmpty === true && emptyToken !== undefined) {
      values.add(emptyToken);
    }
    return { ok: true, sql: build([...values]) };
  }
  if (
    clause.operator === ListFilterOperator.IsEmpty &&
    emptyToken !== undefined
  ) {
    return { ok: true, sql: build([emptyToken]) };
  }
  return refusedListOperator(clause);
}

export function priorityFilter(
  clause: ListFilterClause,
  priority: Prisma.Sql
): ListFilterResult {
  switch (clause.operator) {
    case ListFilterOperator.IsAnyOf: {
      const selected = clause.values.map(String).filter(isPriorityFilterValue);
      if (clause.includeEmpty === true) {
        selected.push(PRIORITY_UNSET_VALUE);
      }
      const { members, includesUnset } = splitPriorityFilter(selected);
      const arms: Prisma.Sql[] = [];
      if (members.length > 0) {
        arms.push(
          Prisma.sql`${priority} IN (${Prisma.join(
            members.map((member) => Prisma.sql`${member}::"Priority"`)
          )})`
        );
      }
      if (includesUnset) {
        arms.push(Prisma.sql`${priority} IS NULL`);
      }
      return {
        ok: true,
        sql:
          arms.length === 0
            ? Prisma.sql`FALSE`
            : Prisma.sql`(${Prisma.join(arms, " OR ")})`,
      };
    }
    case ListFilterOperator.IsEmpty:
      return { ok: true, sql: Prisma.sql`${priority} IS NULL` };
    case ListFilterOperator.IsNotEmpty:
      return { ok: true, sql: Prisma.sql`${priority} IS NOT NULL` };
    default:
      return refusedListOperator(clause);
  }
}

function isPriorityFilterValue(value: string): value is PriorityFilterValue {
  return PRIORITY_FILTER_VALUES.some((member) => member === value);
}
