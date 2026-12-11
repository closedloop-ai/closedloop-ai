import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { DocumentStatusTransition } from "@repo/api/src/types/document-status-mutation";
import type { TransactionClient } from "@repo/database";
import { documentWhere } from "@/lib/artifact-adapters";
import type { LockedDocumentRow } from "./document-row-lock";

export async function writeStatusChanges(
  tx: TransactionClient,
  rows: LockedDocumentRow[],
  status: ArtifactStatus,
  organizationId: string
): Promise<{
  transitions: DocumentStatusTransition[];
  changedIds: string[];
}> {
  const transitions = rows.flatMap((row): DocumentStatusTransition[] =>
    row.status === status
      ? []
      : [{ documentId: row.id, before: row.status, after: status }]
  );
  const changedIds = transitions.map((transition) => transition.documentId);

  if (changedIds.length > 0) {
    await tx.artifact.updateMany({
      where: documentWhere({ id: { in: changedIds }, organizationId }),
      data: { status },
    });
  }

  return { transitions, changedIds };
}
