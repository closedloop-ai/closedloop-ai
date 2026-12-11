import type {
  ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "@repo/api/src/types/artifact-group-by-mode";
import {
  planSectionPages,
  type SectionSize,
} from "@repo/api/src/types/artifact-section-paging";
import { Prisma } from "@repo/database";
import {
  sectionOrderBySql,
  sectionValueSql,
} from "@/lib/artifact-section-order-sql";

export function artifactRenderableSectionProjection(input: {
  groupBy: ArtifactGroupByMode;
  ordering: ArtifactSectionOrdering;
  rowOrderBySql: Prisma.Sql;
}): Prisma.Sql {
  const value = sectionValueSql(input.groupBy, input.ordering);
  return Prisma.sql`
        ${value} AS section_value,
        row_number() OVER (
          ORDER BY ${input.rowOrderBySql}
        ) AS row_ord,
        row_number() OVER (
          PARTITION BY ${value}
          ORDER BY ${input.rowOrderBySql}
        ) AS in_section`;
}

export function artifactSectionSizesSql(
  renderableWithSql: Prisma.Sql,
  groupBy: ArtifactGroupByMode,
  ordering: ArtifactSectionOrdering
): Prisma.Sql {
  return Prisma.sql`
    ${renderableWithSql}
    SELECT section_value, count(*)::int AS size
    FROM renderable
    GROUP BY section_value
    ORDER BY ${sectionOrderBySql(groupBy, ordering)}`;
}

export type ArtifactSectionSlice = {
  sectionValue: string | null;
  lo: number;
  hi: number;
  ordinal: number;
};

export function artifactSectionSliceSql(
  renderableWithSql: Prisma.Sql,
  slices: readonly ArtifactSectionSlice[]
): Prisma.Sql {
  return Prisma.sql`
    ${renderableWithSql},
    wanted AS (
      SELECT *
      FROM unnest(
        ${slices.map((slice) => slice.sectionValue)}::text[],
        ${slices.map((slice) => slice.lo)}::int[],
        ${slices.map((slice) => slice.hi)}::int[],
        ${slices.map((slice) => slice.ordinal)}::int[]
      ) AS t(section_value, lo, hi, ordinal)
    )
    SELECT renderable.id, wanted.ordinal
    FROM renderable
    JOIN wanted
      ON renderable.section_value IS NOT DISTINCT FROM wanted.section_value
     AND renderable.in_section BETWEEN wanted.lo AND wanted.hi
    ORDER BY wanted.ordinal ASC, renderable.in_section ASC`;
}

export type ArtifactSection = {
  ids: string[];
  total: number;
  continued: boolean;
};

export type ArtifactSectionPage = {
  ids: string[];
  total: number;
  totalPages: number;
  rowsBefore: number;
  sections: ArtifactSection[];
};

export function planArtifactSectionPage(
  sizes: ReadonlyArray<{ section_value: string | null; size: number }>,
  pageIndex: number,
  pageSize: number
): {
  slices: ArtifactSectionSlice[];
  total: number;
  totalPages: number;
  rowsBefore: number;
  sectionTotals: number[];
  continued: boolean[];
} {
  const plan = planSectionPages(
    sizes.map(
      (row): SectionSize => ({
        key: sectionKeyOf(row.section_value),
        size: row.size,
      })
    ),
    pageSize
  );
  const total = sizes.reduce((sum, row) => sum + row.size, 0);
  const page = plan.pages[pageIndex];
  if (page === undefined) {
    return {
      continued: [],
      rowsBefore: 0,
      sectionTotals: [],
      slices: [],
      total,
      totalPages: plan.pages.length,
    };
  }
  const rowsBefore = plan.pages
    .slice(0, pageIndex)
    .reduce(
      (sum, earlier) =>
        sum + earlier.slices.reduce((rows, slice) => rows + slice.take, 0),
      0
    );
  return {
    continued: page.slices.map((slice) =>
      page.continuedSectionKeys.has(slice.key)
    ),
    rowsBefore,
    sectionTotals: page.slices.map(
      (slice) => plan.sectionTotals.get(slice.key) ?? 0
    ),
    slices: page.slices.map((slice, ordinal) => ({
      hi: slice.skip + slice.take,
      lo: slice.skip + 1,
      ordinal,
      sectionValue: sectionValueOf(slice.key),
    })),
    total,
    totalPages: plan.pages.length,
  };
}

export function assembleArtifactSectionPage(
  planned: ReturnType<typeof planArtifactSectionPage>,
  rows: ReadonlyArray<{ id: string; ordinal: number }>
): ArtifactSectionPage {
  const idsByOrdinal = new Map<number, string[]>();
  for (const row of rows) {
    const bucket = idsByOrdinal.get(row.ordinal);
    if (bucket === undefined) {
      idsByOrdinal.set(row.ordinal, [row.id]);
    } else {
      bucket.push(row.id);
    }
  }
  const sections = planned.slices.map((_slice, ordinal) => ({
    continued: planned.continued[ordinal] ?? false,
    ids: idsByOrdinal.get(ordinal) ?? [],
    total: planned.sectionTotals[ordinal] ?? 0,
  }));
  return {
    ids: sections.flatMap((section) => section.ids),
    rowsBefore: planned.rowsBefore,
    sections,
    total: planned.total,
    totalPages: planned.totalPages,
  };
}

export const ARTIFACT_SECTION_PAGE_TX_TIMEOUT_MS = 30_000;

const NULL_SECTION_KEY = "";

function sectionKeyOf(value: string | null): string {
  return value ?? NULL_SECTION_KEY;
}

function sectionValueOf(key: string): string | null {
  return key === NULL_SECTION_KEY ? null : key;
}
