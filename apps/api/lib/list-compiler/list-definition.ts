import type {
  ListFilterClause,
  ListQueryRefused,
  ListSortDirection,
  ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import type { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import type { Prisma } from "@repo/database";

export type ListDefinition = {
  id: string;
  fromSql: Prisma.Sql;
  populationSql: Prisma.Sql;
  fields: Readonly<Record<string, ListFieldDefinition>>;
  tiebreak: ListTiebreak;
  defaultSorts: readonly ListSortRule[];
  trailingSorts: readonly ListSortRule[];
  searchSql: (term: string) => Prisma.Sql;
  rowIdSql: Prisma.Sql;
};

export type ListTiebreak = {
  sql: Prisma.Sql;
  type: ListSqlType;
  direction: ListSortDirection;
};

export const ListSqlType = {
  Text: "text",
  Int: "int",
  Float: "float",
  Timestamp: "timestamp",
  Uuid: "uuid",
} as const;
export type ListSqlType = (typeof ListSqlType)[keyof typeof ListSqlType];

export type ListComponentOrdering =
  | { kind: "text"; ordering: ListQueryTextOrdering }
  | { kind: "rank" }
  | { kind: "scalar" };

export type ListSortComponent = {
  valueSql: Prisma.Sql;
  type: ListSqlType;
  nullable: boolean;
  ordering: ListComponentOrdering;
  inverted?: boolean;
};

export type ListFilterResult =
  | { ok: true; sql: Prisma.Sql }
  | { ok: false; refused: ListQueryRefused };

export type ListFieldDefinition = {
  sort?: readonly ListSortComponent[];
  filter?: (clause: ListFilterClause) => ListFilterResult;
  facet?:
    | { valueSql: Prisma.Sql; multiValued?: boolean }
    | { pairsSql: Prisma.Sql; multiValued: true };
  group?: {
    valueSql: Prisma.Sql;
    sort?: readonly ListSortComponent[];
    labelSql?: Prisma.Sql;
  };
  joinSql?: Prisma.Sql;
};

export type ListFacetValueSource =
  | { valueSql: Prisma.Sql }
  | { pairsSql: Prisma.Sql };

export function listField(
  definition: ListDefinition,
  field: string
): ListFieldDefinition | undefined {
  return Object.hasOwn(definition.fields, field)
    ? definition.fields[field]
    : undefined;
}
