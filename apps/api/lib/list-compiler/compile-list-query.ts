import {
  type ListQueryExpression,
  ListQueryRefusal,
  type ListQueryRefused,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { HEADER_LABEL_ALIAS } from "@repo/api/src/utils/list-group-headers";
import { Prisma } from "@repo/database";
import {
  type ListDefinition,
  type ListFieldDefinition,
  listField,
} from "./list-definition";
import {
  type ListFacetInput,
  listFacetSql,
  listMultiFacetSql,
} from "./list-facet-sql";
import type { ListCursorKeySpec } from "./list-keyset-cursor";
import {
  boundValue,
  type ListCursorValue,
  type ListOrderKey,
  listKeySelectSql,
  listKeysetPredicateSql,
  listOrderBySql,
  resolveListOrder,
} from "./list-order-sql";

export type ListCompileRequest = {
  expression: ListQueryExpression;
  search?: string;
  limit: number;
  group?: ListGroupKey & { secondary?: ListGroupKey };
  groupHeadersBy?: string | { field: string; secondary?: string };
};

export type ListGroupKey = { field: string; key: string | null };

export type CompiledListQuery = {
  pageSql: (after?: readonly ListCursorValue[]) => Prisma.Sql;
  anchorSql: (after: readonly ListCursorValue[]) => Prisma.Sql;
  offsetPageSql: (window: ListOffsetWindow) => Prisma.Sql;
  idSql: Prisma.Sql;
  countSql: Prisma.Sql;
  fromSql: Prisma.Sql;
  whereSql: Prisma.Sql;
  facetSql: Prisma.Sql | null;
  facets: readonly ListFacetInput[];
  facetStatements: readonly {
    sql: Prisma.Sql;
    facets: readonly ListFacetInput[];
  }[];
  groupHeaderSql: Prisma.Sql | null;
  keys: readonly ListCursorKeySpec[];
};

export type ListOffsetWindow = {
  take?: number;
  skip: number;
  andWhere?: Prisma.Sql;
};

export type ListCompileResult =
  | { ok: true; compiled: CompiledListQuery }
  | { ok: false; refused: ListQueryRefused };

export function compileListQuery(
  definition: ListDefinition,
  request: ListCompileRequest
): ListCompileResult {
  const clauses = compileClauses(definition, request.expression);
  if (!clauses.ok) {
    return clauses;
  }
  const order = resolveListOrder(definition, request.expression.sorts);
  if (!order.ok) {
    return order;
  }
  const membership = groupMembershipSql(definition, request.group);
  if (!membership.ok) {
    return membership;
  }
  const scoped = [
    definition.populationSql,
    ...(request.search === undefined
      ? []
      : [definition.searchSql(request.search)]),
    ...membership.sql,
  ];
  const whereSql = conjunction([
    ...scoped,
    ...clauses.byField.map(({ sql }) => sql),
  ]);
  const facets = facetInputs(definition, clauses.byField);
  const scalarFacets = facets.filter((facet) => !facet.multiValued);
  const facetBase = conjunction([
    ...scoped,
    ...clauses.byField
      .filter(({ field }) => !facets.some((facet) => facet.field === field))
      .map(({ sql }) => sql),
  ]);
  const headers = groupHeaderSql(definition, request.groupHeadersBy, whereSql);
  if (!headers.ok) {
    return headers;
  }
  const facetSql = listFacetSql(definition, scalarFacets, facetBase, facets);
  const facetStatements = [
    ...(facetSql === null ? [] : [{ sql: facetSql, facets: scalarFacets }]),
    ...listMultiFacetSql(definition, facets, facetBase).map(
      ({ facet, sql }) => ({
        sql,
        facets: [facet],
      })
    ),
  ];
  return {
    ok: true,
    compiled: {
      pageSql: (after) =>
        pageSql(definition, order, whereSql, request.limit, after),
      anchorSql: (after) => anchorSql(definition, order, after),
      offsetPageSql: (window) =>
        offsetPageSql(definition, order, whereSql, window),
      idSql: Prisma.sql`SELECT ${definition.rowIdSql} AS id FROM ${definition.fromSql} WHERE ${whereSql}`,
      countSql: Prisma.sql`SELECT count(*)::int AS total FROM ${definition.fromSql} WHERE ${whereSql}`,
      fromSql: definition.fromSql,
      whereSql,
      facetSql,
      facets,
      facetStatements,
      groupHeaderSql: headers.sql,
      keys: order.keys.map((key) => ({
        type: key.type,
        nullable: key.nullable,
      })),
    },
  };
}

type FieldClause = { field: string; sql: Prisma.Sql };

function compileClauses(
  definition: ListDefinition,
  expression: ListQueryExpression
):
  | { ok: true; byField: FieldClause[] }
  | { ok: false; refused: ListQueryRefused } {
  const byField: FieldClause[] = [];
  for (const clause of expression.filters ?? []) {
    const field = listField(definition, clause.field);
    if (!field?.filter) {
      return {
        ok: false,
        refused: {
          code: ListQueryRefusal.UnsupportedField,
          details: { field: clause.field },
        },
      };
    }
    const compiled = field.filter(clause);
    if (!compiled.ok) {
      return compiled;
    }
    byField.push({ field: clause.field, sql: compiled.sql });
  }
  return { ok: true, byField };
}

function pageSql(
  definition: ListDefinition,
  order: { keys: ListOrderKey[]; joins: Prisma.Sql[] },
  whereSql: Prisma.Sql,
  limit: number,
  after: readonly ListCursorValue[] | undefined
): Prisma.Sql {
  const keyset =
    after === undefined
      ? Prisma.empty
      : Prisma.sql`AND ${listKeysetPredicateSql(order.keys, after)}`;
  return Prisma.sql`
    SELECT ${definition.rowIdSql} AS id, ${listKeySelectSql(order.keys)}
    FROM ${definition.fromSql}
    ${joinsSql(order.joins)}
    WHERE ${whereSql} ${keyset}
    ORDER BY ${listOrderBySql(order.keys)}
    LIMIT ${limit + 1}
  `;
}

function offsetPageSql(
  definition: ListDefinition,
  order: { keys: ListOrderKey[]; joins: Prisma.Sql[] },
  whereSql: Prisma.Sql,
  window: ListOffsetWindow
): Prisma.Sql {
  return Prisma.sql`
    SELECT ${definition.rowIdSql} AS id
    FROM ${definition.fromSql}
    ${joinsSql(order.joins)}
    WHERE ${whereSql}
    ${window.andWhere === undefined ? Prisma.empty : Prisma.sql`AND (${window.andWhere})`}
    ORDER BY ${listOrderBySql(order.keys)}
    ${window.take === undefined ? Prisma.empty : Prisma.sql`LIMIT ${window.take}`}
    OFFSET ${window.skip}
  `;
}

function anchorSql(
  definition: ListDefinition,
  order: { keys: ListOrderKey[]; joins: Prisma.Sql[] },
  after: readonly ListCursorValue[]
): Prisma.Sql {
  const { tiebreak } = definition;
  return Prisma.sql`
    SELECT ${listKeySelectSql(order.keys)}
    FROM ${definition.fromSql}
    ${joinsSql(order.joins)}
    WHERE (${definition.populationSql})
      AND ${tiebreak.sql} = ${boundValue(after.at(-1) ?? null, tiebreak.type)}
    LIMIT 1
  `;
}

function facetInputs(
  definition: ListDefinition,
  clauses: readonly FieldClause[]
): ListFacetInput[] {
  return Object.entries(definition.fields).flatMap(([field, spec]) =>
    spec.facet
      ? [
          {
            field,
            source:
              "pairsSql" in spec.facet
                ? { pairsSql: spec.facet.pairsSql }
                : { valueSql: spec.facet.valueSql },
            multiValued: spec.facet.multiValued === true,
            clauseSql: clauses.find((clause) => clause.field === field)?.sql,
          },
        ]
      : []
  );
}

type SqlResult<T> =
  | { ok: true; sql: T }
  | { ok: false; refused: ListQueryRefused };

function groupMembershipSql(
  definition: ListDefinition,
  group: ListCompileRequest["group"]
): SqlResult<Prisma.Sql[]> {
  if (group === undefined) {
    return { ok: true, sql: [] };
  }
  const levels = group.secondary ? [group, group.secondary] : [group];
  const sql: Prisma.Sql[] = [];
  for (const level of levels) {
    const field = groupableField(definition, level.field);
    if (!field.ok) {
      return field;
    }
    const value = field.sql.valueSql;
    sql.push(
      level.key === null
        ? Prisma.sql`${value} IS NULL`
        : Prisma.sql`${value} = ${level.key}`
    );
  }
  return { ok: true, sql };
}

function groupHeaderSql(
  definition: ListDefinition,
  groupBy: ListCompileRequest["groupHeadersBy"],
  whereSql: Prisma.Sql
): SqlResult<Prisma.Sql | null> {
  if (groupBy === undefined) {
    return { ok: true, sql: null };
  }
  const { field, secondary } =
    typeof groupBy === "string"
      ? { field: groupBy, secondary: undefined }
      : groupBy;
  const primary = headerLevel(definition, field, "key");
  if (!primary.ok) {
    return primary;
  }
  if (secondary === undefined) {
    return {
      ok: true,
      sql: Prisma.sql`
      SELECT ${primary.sql.select}, count(*)::int AS count${labelColumnsSql(primary.sql.labels)}
      FROM ${definition.fromSql}
      ${joinsSql(primary.sql.joins)}
      WHERE ${whereSql}
      GROUP BY 1
      ORDER BY ${Prisma.join(primary.sql.order, ", ")}
    `,
    };
  }
  const nested = headerLevel(definition, secondary, "subkey");
  if (!nested.ok) {
    return nested;
  }
  if (sharesJoin(primary.sql.joins, nested.sql.joins)) {
    return {
      ok: false,
      refused: {
        code: ListQueryRefusal.UnsupportedField,
        details: { field: secondary },
      },
    };
  }
  return {
    ok: true,
    sql: Prisma.sql`
      SELECT ${primary.sql.select}, ${nested.sql.select}, count(*)::int AS count${labelColumnsSql([...primary.sql.labels, ...nested.sql.labels])}
      FROM ${definition.fromSql}
      ${joinsSql([...primary.sql.joins, ...nested.sql.joins])}
      WHERE ${whereSql}
      GROUP BY 1, 2
      ORDER BY ${Prisma.join([...primary.sql.order, ...nested.sql.order], ", ")}
    `,
  };
}

function headerLevel(
  definition: ListDefinition,
  field: string,
  alias: "key" | "subkey"
): SqlResult<{
  select: Prisma.Sql;
  labels: Prisma.Sql[];
  joins: Prisma.Sql[];
  order: Prisma.Sql[];
}> {
  const groupable = groupableField(definition, field);
  if (!groupable.ok) {
    return groupable;
  }
  const spec = groupable.sql;
  const sort = spec.group?.sort ?? spec.sort;
  const order = resolveListOrder(
    {
      ...definition,
      fields: { [field]: { ...spec, sort } },
      defaultSorts: [],
      trailingSorts: [],
    },
    sort ? [{ field, direction: ListSortDirection.Asc }] : []
  );
  const rankTerms = order.ok
    ? order.keys
        .slice(0, -1)
        .map((key) => Prisma.sql`min(${key.compareSql}) ASC NULLS LAST`)
    : [];
  const name = Prisma.raw(alias);
  const labelSql = spec.group?.labelSql;
  return {
    ok: true,
    sql: {
      select: Prisma.sql`(${spec.valueSql}) COLLATE "C" AS ${name}`,
      labels:
        labelSql === undefined
          ? []
          : [
              Prisma.sql`min(${labelSql}) AS ${Prisma.raw(HEADER_LABEL_ALIAS[alias])}`,
            ],
      joins: spec.joinSql ? [spec.joinSql] : [],
      order: [...rankTerms, Prisma.sql`${name} ASC NULLS LAST`],
    },
  };
}

function sharesJoin(
  left: readonly Prisma.Sql[],
  right: readonly Prisma.Sql[]
): boolean {
  return left.some((join) => right.some((other) => other.sql === join.sql));
}

function groupableField(
  definition: ListDefinition,
  field: string
): SqlResult<ListFieldDefinition & { valueSql: Prisma.Sql }> {
  const spec = listField(definition, field);
  if (!spec?.group) {
    return {
      ok: false,
      refused: { code: ListQueryRefusal.UnsupportedField, details: { field } },
    };
  }
  return { ok: true, sql: { ...spec, valueSql: spec.group.valueSql } };
}

function conjunction(parts: readonly Prisma.Sql[]): Prisma.Sql {
  return parts.length === 0
    ? Prisma.sql`TRUE`
    : Prisma.join(
        parts.map((part) => Prisma.sql`(${part})`),
        " AND "
      );
}

function joinsSql(joins: readonly Prisma.Sql[]): Prisma.Sql {
  return joins.length === 0 ? Prisma.empty : Prisma.join(joins, " ");
}

function labelColumnsSql(labels: readonly Prisma.Sql[]): Prisma.Sql {
  return labels.length === 0
    ? Prisma.empty
    : Prisma.sql`, ${Prisma.join(labels, ", ")}`;
}
