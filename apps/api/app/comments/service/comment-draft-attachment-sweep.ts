import { Prisma, withDb } from "@repo/database";
import {
  deleteAttachmentObjects,
  type StoredAttachmentObject,
} from "./comment-attachment-commands";

export const COMMENT_DRAFT_ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;
export const COMMENT_DRAFT_SWEEP_BATCH_SIZE = 500;
export const COMMENT_DRAFT_SWEEP_MAX_BATCHES = 10;

export type CommentDraftSweepResult = {
  deleted: number;
  cutoff: string;
  truncated: boolean;
};

export async function sweepExpiredCommentDraftAttachments(
  now: Date = new Date()
): Promise<CommentDraftSweepResult> {
  const cutoff = new Date(now.getTime() - COMMENT_DRAFT_ATTACHMENT_TTL_MS);
  let deleted = 0;
  for (let batch = 0; batch < COMMENT_DRAFT_SWEEP_MAX_BATCHES; batch += 1) {
    const rows = await withDb((db) =>
      db.$queryRaw<DeletedDraft[]>(Prisma.sql`
        DELETE FROM comment_attachments a
        USING artifacts ar
        WHERE a.id IN (
            SELECT d.id FROM comment_attachments d
            WHERE d.comment_id IS NULL AND d.created_at < ${cutoff}
            ORDER BY d.created_at
            LIMIT ${COMMENT_DRAFT_SWEEP_BATCH_SIZE}
          )
          AND a.comment_id IS NULL
          AND ar.id = a.artifact_id
        RETURNING a.bucket, a.key, ar.organization_id AS "organizationId"`)
    );
    deleted += rows.length;
    await deleteDraftObjects(rows);
    if (rows.length < COMMENT_DRAFT_SWEEP_BATCH_SIZE) {
      return { deleted, cutoff: cutoff.toISOString(), truncated: false };
    }
  }
  return { deleted, cutoff: cutoff.toISOString(), truncated: true };
}

type DeletedDraft = {
  bucket: string | null;
  key: string | null;
  organizationId: string;
};

async function deleteDraftObjects(rows: readonly DeletedDraft[]) {
  const byOrg = new Map<string, StoredAttachmentObject[]>();
  for (const { bucket, key, organizationId } of rows) {
    if (!(bucket && key)) {
      continue;
    }
    const objects = byOrg.get(organizationId);
    if (objects) {
      objects.push({ bucket, key });
    } else {
      byOrg.set(organizationId, [{ bucket, key }]);
    }
  }
  for (const [organizationId, objects] of byOrg) {
    await deleteAttachmentObjects(organizationId, objects);
  }
}
