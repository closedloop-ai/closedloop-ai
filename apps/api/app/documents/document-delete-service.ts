import { ArtifactType } from "@repo/api/src/types/artifact";
import { AuditAction, AuditObjectType } from "@repo/api/src/types/audit";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import type { ArtifactSubtype } from "@repo/database";
import { withDb } from "@repo/database";
import {
  type AuditActor,
  enqueueAuditEvent,
  enqueueAuditEvents,
} from "@/app/audit/audit-emit-service";
import { searchIndexService } from "@/app/search/search-index-service";
import { withBulkTransaction } from "@/lib/bulk-mutation-transaction";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { isFrozenTemplateType } from "./frozen-template";
import { deleteDocumentRoom } from "./room-utils";

export type DeletedDocumentRow = {
  slug: string | null;
  name: string;
  subtype: ArtifactSubtype | null;
  status: string;
  projectId: string | null;
};

export const DELETED_DOCUMENT_SELECT = {
  slug: true,
  name: true,
  subtype: true,
  status: true,
  projectId: true,
} as const;

export type DeletedDocumentAuditDetail = {
  slug: string | null;
  title: string;
  subtype: ArtifactSubtype | null;
  status: string;
  projectId: string | null;
};

export function deletedDocumentAuditDetail(
  row: DeletedDocumentRow
): DeletedDocumentAuditDetail {
  return {
    slug: row.slug,
    title: row.name,
    subtype: row.subtype,
    status: row.status,
    projectId: row.projectId,
  };
}

export const documentDeleteService = {
  async delete(
    id: string,
    organizationId: string,
    actor: AuditActor,
    recordWrite?: RecordWriteInTransaction<{ documentId: string }>
  ): Promise<DocumentDeleteResult> {
    const artifact = await withDb((db) =>
      db.artifact.findUnique({
        where: { id, organizationId },
        select: { type: true, subtype: true },
      })
    );

    if (isFrozenTemplateType(artifact?.subtype)) {
      return { refusedFrozenTemplate: true };
    }

    if (artifact?.type !== ArtifactType.Document) {
      return { refusedFrozenTemplate: false };
    }

    const deleted = await withDb.tx(async (tx) => {
      const row = await tx.artifact.delete({
        where: { id, organizationId },
        select: DELETED_DOCUMENT_SELECT,
      });
      await enqueueAuditEvent({
        organizationId,
        actor,
        action: AuditAction.DocumentDeleted,
        objectType: AuditObjectType.Document,
        objectId: id,
        detail: deletedDocumentAuditDetail(row),
      });
      await recordWrite?.(tx, { documentId: id });
      return row;
    });

    searchIndexService.removeAfterCommit({
      organizationId,
      entityType: SearchEntityType.Document,
      entityId: id,
    });

    if (deleted.slug) {
      deleteDocumentRoom(organizationId, deleted.slug);
    }
    return { refusedFrozenTemplate: false };
  },

  enqueueBatchAuditEvents(
    organizationId: string,
    actor: AuditActor,
    rows: readonly (DeletedDocumentRow & { id: string })[],
    transactionId: string
  ): Promise<void> {
    return enqueueAuditEvents(
      rows.map((row) => ({
        organizationId,
        actor,
        action: AuditAction.DocumentDeleted,
        objectType: AuditObjectType.Document,
        objectId: row.id,
        detail: withBulkTransaction(
          deletedDocumentAuditDetail(row),
          transactionId
        ),
      }))
    );
  },
};

type DocumentDeleteResult = { refusedFrozenTemplate: boolean };
