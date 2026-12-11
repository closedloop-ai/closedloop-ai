import { deleteObjects, listObjects } from "@repo/aws";
import { keys as awsKeys } from "@repo/aws/keys";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { getSafeAttachmentStorageErrorMessage } from "./attachment-storage-key-redaction";
import { ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS } from "./attachments-service";

const ATTACHMENT_KEY_PREFIX = "attachments/";

const S3_LIST_PAGE_SIZE = 1000;

export type AttachmentReconcileResult = {
  summary: string;
  scanned: number;
  orphansDeleted: number;
  exitCode: 0 | 1;
};

async function findUnreferencedKeys(
  keys: string[],
  bucket: string
): Promise<string[]> {
  if (keys.length === 0) {
    return [];
  }
  const existing = await withDb((db) =>
    db.fileAttachment.findMany({
      where: { bucket, key: { in: keys } },
      select: { key: true },
    })
  );
  const referenced = new Set(existing.map((row) => row.key));
  return keys.filter((key) => !referenced.has(key));
}

export const attachmentReconcileService = {
  async runReconcileSweep(
    now: Date = new Date()
  ): Promise<AttachmentReconcileResult> {
    const bucket = awsKeys().FILE_ATTACHMENTS_BUCKET;
    if (!bucket) {
      return {
        summary: "FILE_ATTACHMENTS_BUCKET not configured; reconcile skipped",
        scanned: 0,
        orphansDeleted: 0,
        exitCode: 0,
      };
    }

    const cutoff = new Date(
      now.getTime() - ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS * 1000
    );

    let scanned = 0;
    let orphansDeleted = 0;

    try {
      let continuationToken: string | undefined;

      do {
        const page = await listObjects({
          prefix: ATTACHMENT_KEY_PREFIX,
          continuationToken,
          maxKeys: S3_LIST_PAGE_SIZE,
          bucket,
        });
        scanned += page.objects.length;

        const candidateKeys = page.objects
          .filter(
            (obj) => obj.lastModified !== undefined && obj.lastModified < cutoff
          )
          .map((obj) => obj.key);

        const orphanKeys = await findUnreferencedKeys(candidateKeys, bucket);
        if (orphanKeys.length > 0) {
          await deleteObjects(orphanKeys, bucket);
          orphansDeleted += orphanKeys.length;
        }

        continuationToken = page.nextContinuationToken;
      } while (continuationToken);

      return {
        summary: `Scanned ${scanned} attachment object(s); deleted ${orphansDeleted} orphaned object(s) with no backing row (older than ${ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS}s)`,
        scanned,
        orphansDeleted,
        exitCode: 0,
      };
    } catch (err) {
      const message = getSafeAttachmentStorageErrorMessage(err);
      log.error("[reconcile-attachments] reconcile sweep failed", {
        error: message,
        scanned,
        orphansDeleted,
        cutoff: cutoff.toISOString(),
      });
      return {
        summary: `Attachment reconcile sweep failed after scanning ${scanned} object(s), deleting ${orphansDeleted}: ${message}`,
        scanned,
        orphansDeleted,
        exitCode: 1,
      };
    }
  },
};
