import { ArtifactType, Prisma, type TransactionClient } from "@repo/database";
import { notFrozenTemplateSql } from "./frozen-template";

export type LockedDocumentRow = {
  id: string;
  status: string;
  subtype: string | null;
};

export function lockDocumentRows(
  tx: TransactionClient,
  documentIds: string[],
  organizationId: string
): Promise<LockedDocumentRow[]> {
  if (documentIds.length === 0) {
    return Promise.resolve([]);
  }
  const documentIdSql = Prisma.join(
    documentIds.map((documentId) => Prisma.sql`${documentId}::uuid`)
  );

  return tx.$queryRaw<LockedDocumentRow[]>(Prisma.sql`
    SELECT "id", "status", "subtype"
    FROM "artifacts"
    WHERE "id" IN (${documentIdSql})
      AND "organization_id" = ${organizationId}::uuid
      AND "type" = ${ArtifactType.DOCUMENT}::"ArtifactType"
      ${notFrozenTemplateSql()}
    ORDER BY "id" ASC
    FOR NO KEY UPDATE
  `);
}
