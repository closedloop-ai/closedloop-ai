import "server-only";

import {
  type AttachmentByteBudgetExceededError,
  AttachmentUploadError,
} from "@repo/api/src/types/attachment";
import {
  Result,
  type Result as ServiceResult,
} from "@repo/api/src/types/result";
import { withDb } from "@repo/database";

// ISS-10578: per-document total, media and non-media in one pool. The size is a
// lane decision recorded on ISS-10578 (ten maximum-size media files).
export const DOCUMENT_ATTACHMENT_BYTE_BUDGET = 5 * 1024 * 1024 * 1024;

/**
 * Runs `write` only when `sizeBytes` fits in the document's remaining budget.
 * The check and the write share one transaction under a per-document advisory
 * lock, so concurrent uploads cannot each pass against the same total. Rows the
 * row-reconcile sweep marked absent (a presigned PUT that never landed) do not
 * count; in-flight rows do, so a burst of presigns cannot outrun the budget.
 */
export function writeWithinDocumentAttachmentByteBudget<T>(
  input: { documentId: string; organizationId: string; sizeBytes: number },
  write: () => Promise<T>
): Promise<ServiceResult<T, AttachmentByteBudgetExceededError>> {
  return withDb.tx(
    async (
      tx
    ): Promise<ServiceResult<T, AttachmentByteBudgetExceededError>> => {
      const lockIdentity = documentAttachmentByteBudgetLockIdentity(
        input.documentId
      );
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0::bigint))`;
      const usage = await tx.fileAttachment.aggregate({
        where: {
          artifactId: input.documentId,
          artifact: { organizationId: input.organizationId },
          reconcileAbsent: false,
        },
        _sum: { sizeBytes: true },
      });
      const usedBytes = usage._sum.sizeBytes ?? 0;
      if (usedBytes + input.sizeBytes > DOCUMENT_ATTACHMENT_BYTE_BUDGET) {
        return Result.err({
          type: AttachmentUploadError.ByteBudgetExceeded,
          budgetBytes: DOCUMENT_ATTACHMENT_BYTE_BUDGET,
          usedBytes,
        });
      }
      return Result.ok(await write());
    }
  );
}

export function documentAttachmentByteBudgetLockIdentity(
  documentId: string
): string {
  return `iss-10578:document-attachment-bytes:${documentId}`;
}
