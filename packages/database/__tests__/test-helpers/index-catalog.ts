import type { PrismaClient } from "../../generated/client";

export type IndexCatalogRow = {
  indexdef: string;
  indisvalid: boolean;
  indisunique: boolean;
};

type QueryableContext = {
  prisma: Pick<PrismaClient, "$queryRawUnsafe">;
};

const INDEX_CATALOG_QUERY = `SELECT pg_get_indexdef(i.indexrelid) AS indexdef,
            i.indisvalid,
            i.indisunique
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_class t ON t.oid = i.indrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema()
        AND t.relname = $1
        AND c.relname = $2`;

export async function indexCatalogRow(
  ctx: QueryableContext,
  table: string,
  indexName: string
): Promise<IndexCatalogRow> {
  const rows = await ctx.prisma.$queryRawUnsafe<IndexCatalogRow[]>(
    INDEX_CATALOG_QUERY,
    table,
    indexName
  );
  if (rows.length !== 1) {
    throw new Error(
      `Expected exactly one "${indexName}" index on "${table}", found ${rows.length}. Did its migration's CREATE INDEX statement survive, and did migrate deploy run against this database?`
    );
  }
  return rows[0];
}
