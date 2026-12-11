import { Prisma, type TransactionClient } from "@repo/database";

type LockedIdRow = { id: string };

export async function lockBatchTag(
  tx: TransactionClient,
  tagId: string,
  organizationId: string
): Promise<boolean> {
  const rows = await tx.$queryRaw<LockedIdRow[]>(Prisma.sql`
    SELECT "id"
    FROM "tags"
    WHERE "id" = ${tagId}::uuid
      AND "organization_id" = ${organizationId}::uuid
    FOR KEY SHARE
  `);
  return rows.length > 0;
}

export async function lockBatchTagArtifacts(
  tx: TransactionClient,
  artifactIds: readonly string[],
  organizationId: string
): Promise<Set<string>> {
  if (artifactIds.length === 0) {
    return new Set();
  }
  const artifactIdSql = Prisma.join(
    artifactIds.map((artifactId) => Prisma.sql`${artifactId}::uuid`)
  );
  const rows = await tx.$queryRaw<LockedIdRow[]>(Prisma.sql`
    SELECT "id"
    FROM "artifacts"
    WHERE "id" IN (${artifactIdSql})
      AND "organization_id" = ${organizationId}::uuid
    ORDER BY "id" ASC
    FOR KEY SHARE
  `);
  return new Set(rows.map((row) => row.id.toLowerCase()));
}

export type RecordBatchTagReceipt = (
  tx: TransactionClient,
  changedIds: readonly string[],
  targetIds: readonly string[]
) => Promise<void>;
