import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import { Prisma } from "@repo/database";
import type { ListDefinition, ListFacetValueSource } from "./list-definition";

export type ListFacetInput = {
  field: string;
  source: ListFacetValueSource;
  multiValued: boolean;
  clauseSql: Prisma.Sql | undefined;
};

export function listFacetSql(
  definition: ListDefinition,
  facets: readonly ListFacetInput[],
  baseWhereSql: Prisma.Sql,
  allFacets: readonly ListFacetInput[] = facets
): Prisma.Sql | null {
  if (facets.length === 0) {
    return null;
  }
  const flags = facets.map((_, index) => {
    const others = allFacets.flatMap((other) =>
      other.field !== facets[index]?.field && other.clauseSql
        ? [other.clauseSql]
        : []
    );
    return others.length === 0
      ? Prisma.sql`TRUE`
      : Prisma.sql`(${Prisma.join(others, " AND ")})`;
  });
  const innerColumns = facets.flatMap((facet, index) => [
    "pairsSql" in facet.source || facet.multiValued
      ? Prisma.sql`${facetUnnestAlias(index)}.v AS ${facetValueAlias(index)}`
      : Prisma.sql`${facet.source.valueSql} AS ${facetValueAlias(index)}`,
    Prisma.sql`${flags[index]} AS ${facetFlagAlias(index)}`,
  ]);
  const joins = facets.flatMap((facet, index) =>
    facetJoinSql(definition, facet, index)
  );
  const rowCount = facets.some(
    (facet) => facet.multiValued && "valueSql" in facet.source
  )
    ? Prisma.sql`count(DISTINCT s.row_id)`
    : Prisma.sql`count(*)`;
  const outerColumns = facets.flatMap((_, index) => [
    Prisma.sql`GROUPING(s.${facetValueAlias(index)})::int AS ${Prisma.raw(`g${index}`)}`,
    Prisma.sql`s.${facetValueAlias(index)}::text AS ${facetValueAlias(index)}`,
    Prisma.sql`(${rowCount} FILTER (WHERE s.${facetFlagAlias(index)}))::int AS ${Prisma.raw(`c${index}`)}`,
  ]);
  const sets = facets.map(
    (_, index) => Prisma.sql`(s.${facetValueAlias(index)})`
  );
  const optionOrder = facets.map(
    (_, index) => Prisma.sql`${facetValueAlias(index)} ASC NULLS LAST`
  );
  const rowsSql = Prisma.sql`
      SELECT ${definition.rowIdSql} AS row_id, ${Prisma.join(innerColumns, ", ")}
      FROM ${definition.fromSql}
      ${joins.length === 0 ? Prisma.empty : Prisma.join(joins, " ")}
      WHERE ${baseWhereSql}
        AND (${Prisma.join(flags, " OR ")})`;
  if (sets.length === 1) {
    return Prisma.sql`
    SELECT ${Prisma.join(outerColumns, ", ")}
    FROM (${rowsSql}
    ) s
    GROUP BY GROUPING SETS (${Prisma.join(sets, ", ")})
    ORDER BY ${Prisma.join(optionOrder, ", ")}
  `;
  }
  return Prisma.sql`
    WITH s AS MATERIALIZED (${rowsSql}
    )
    SELECT ${Prisma.join(outerColumns, ", ")}
    FROM s
    GROUP BY GROUPING SETS (${Prisma.join(sets, ", ")})
    ORDER BY ${Prisma.join(optionOrder, ", ")}
  `;
}

export function listMultiFacetSql(
  definition: ListDefinition,
  facets: readonly ListFacetInput[],
  baseWhereSql: Prisma.Sql
): { facet: ListFacetInput; sql: Prisma.Sql }[] {
  return facets.flatMap((facet) => {
    if (!facet.multiValued) {
      return [];
    }
    const sql = listFacetSql(definition, [facet], baseWhereSql, facets);
    return sql === null ? [] : [{ facet, sql }];
  });
}

export function readListFacetRows(
  facets: readonly ListFacetInput[],
  rows: readonly Record<string, unknown>[]
): ListFacetCounts {
  const counts: ListFacetCounts = Object.create(null);
  for (const facet of facets) {
    counts[facet.field] = {
      availability: BranchListFacetAvailability.Complete,
      options: [],
    };
  }
  for (const row of rows) {
    for (const [index, facet] of facets.entries()) {
      if (row[`g${index}`] !== 0) {
        continue;
      }
      const count = row[`c${index}`];
      const value = row[`f${index}`];
      if (typeof count === "number" && count > 0) {
        counts[facet.field]?.options.push({
          value: typeof value === "string" ? value : null,
          count,
        });
      }
    }
  }
  return counts;
}

function facetJoinSql(
  definition: ListDefinition,
  facet: ListFacetInput,
  index: number
): Prisma.Sql[] {
  const alias = facetUnnestAlias(index);
  if ("pairsSql" in facet.source) {
    return [
      Prisma.sql`LEFT JOIN (SELECT DISTINCT p.row_id, p.v FROM (${facet.source.pairsSql}) p) AS ${alias} ON ${alias}.row_id = ${definition.rowIdSql}`,
    ];
  }
  return facet.multiValued
    ? [
        Prisma.sql`LEFT JOIN LATERAL unnest(${facet.source.valueSql}) AS ${alias}(v) ON TRUE`,
      ]
    : [];
}

function facetValueAlias(index: number): Prisma.Sql {
  return Prisma.raw(`f${index}`);
}

function facetFlagAlias(index: number): Prisma.Sql {
  return Prisma.raw(`in${index}`);
}

function facetUnnestAlias(index: number): Prisma.Sql {
  return Prisma.raw(`fx${index}`);
}
