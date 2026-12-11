import {
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { ListQueryTextOrdering } from "@repo/api/src/types/list-query-ordering-semantics";
import { Prisma } from "@repo/database";
import {
  type ListDefinition,
  ListSqlType,
} from "@/lib/list-compiler/list-definition";
import { listAnyOfFilter } from "@/lib/list-compiler/list-filter-sql";

export const FixtureField = {
  Name: "name",
  Slug: "slug",
  Code: "code",
  Created: "created",
  Color: "color",
  Size: "size",
  Rank: "rank",
  Tier: "tier",
  Maker: "maker",
  Brand: "brand",
} as const;

const MAKER_JOIN = Prisma.sql`LEFT JOIN makers m ON m.id = i.maker_id`;

export const FIXTURE_DEFINITION: ListDefinition = {
  id: "fixture",
  fromSql: Prisma.sql`items i`,
  populationSql: Prisma.sql`i.org_id = ${"org-1"}`,
  fields: {
    [FixtureField.Name]: {
      sort: [
        {
          valueSql: Prisma.sql`i.name`,
          type: ListSqlType.Text,
          nullable: false,
          ordering: { kind: "text", ordering: ListQueryTextOrdering.Collated },
        },
      ],
    },
    [FixtureField.Slug]: {
      sort: [
        {
          valueSql: Prisma.sql`i.slug`,
          type: ListSqlType.Text,
          nullable: true,
          ordering: { kind: "text", ordering: ListQueryTextOrdering.Natural },
        },
      ],
    },
    [FixtureField.Code]: {
      sort: [
        {
          valueSql: Prisma.sql`i.code`,
          type: ListSqlType.Text,
          nullable: false,
          ordering: { kind: "text", ordering: ListQueryTextOrdering.CodeUnit },
        },
      ],
    },
    [FixtureField.Created]: {
      sort: [
        {
          valueSql: Prisma.sql`i.created_at`,
          type: ListSqlType.Timestamp,
          nullable: false,
          ordering: { kind: "scalar" },
        },
      ],
    },
    [FixtureField.Rank]: {
      sort: [
        {
          valueSql: Prisma.sql`i.rank`,
          type: ListSqlType.Int,
          nullable: false,
          ordering: { kind: "rank" },
        },
      ],
    },
    [FixtureField.Color]: {
      filter: (clause) =>
        listAnyOfFilter(
          clause,
          (values) => Prisma.sql`i.color IN (${Prisma.join(values)})`
        ),
      facet: { valueSql: Prisma.sql`i.color` },
      group: { valueSql: Prisma.sql`i.color` },
    },
    [FixtureField.Tier]: {
      sort: [
        {
          valueSql: Prisma.sql`i.tier_rank`,
          type: ListSqlType.Int,
          nullable: true,
          ordering: { kind: "rank" },
        },
      ],
      group: { valueSql: Prisma.sql`i.tier` },
    },
    [FixtureField.Maker]: {
      group: { valueSql: Prisma.sql`i.maker_id::text` },
      joinSql: MAKER_JOIN,
    },
    [FixtureField.Brand]: {
      group: { valueSql: Prisma.sql`i.brand` },
      joinSql: MAKER_JOIN,
    },
    [FixtureField.Size]: {
      filter: (clause) =>
        listAnyOfFilter(
          clause,
          (values) => Prisma.sql`i.size IN (${Prisma.join(values)})`
        ),
      facet: { valueSql: Prisma.sql`i.size` },
    },
  },
  tiebreak: {
    sql: Prisma.sql`i.id`,
    type: ListSqlType.Uuid,
    direction: ListSortDirection.Desc,
  },
  defaultSorts: [
    { field: FixtureField.Created, direction: ListSortDirection.Desc },
  ],
  trailingSorts: [],
  searchSql: (term) => Prisma.sql`i.name ILIKE ${`%${term}%`}`,
  rowIdSql: Prisma.sql`i.id`,
};

export function anyOf(field: string, values: string[]) {
  return { field, operator: ListFilterOperator.IsAnyOf, values };
}

const WHITESPACE_RUN = /\s+/g;

export function flat(sql: Prisma.Sql): string {
  return sql.text.replaceAll(WHITESPACE_RUN, " ").trim();
}
