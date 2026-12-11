import {
  InlineImageResolveSkipReason,
  isImageMimeType,
  type ResolveInlineImagesResponse,
} from "@repo/api/src/types/attachment";
import type {
  CommentDraftAttachmentCompleted,
  CommentDraftAttachmentUpload,
  CreateCommentDraftAttachmentRequest,
} from "@repo/api/src/types/comment-attachment-transfer";
import { CommentCapability } from "@repo/api/src/types/comment-capabilities";
import { CommentErrorCode } from "@repo/api/src/types/comment-error-code";
import { Result } from "@repo/api/src/types/result";
import { getSignedUploadUrl, headAttachmentObject } from "@repo/aws";
import { keys as awsKeys } from "@repo/aws/keys";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { v7 as uuidv7 } from "uuid";
import { consumeAttachmentUploadLimit } from "@/app/documents/attachment-upload-rate-limit";
import {
  ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS,
  signInlineImageDownload,
} from "@/app/documents/attachments-service";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  type AttachActor,
  COMMENT_ATTACHMENT_KEY_PREFIX,
  type CommentAttachmentUploadError,
  type StoredAttachmentObject,
} from "./comment-attachment-commands";
import {
  type CommentViewer,
  createCommentLiveState,
  isCapabilityAvailable,
} from "./comment-capabilities";
import type { CommentWritten } from "./comment-command-pipeline";
import { readServedTarget } from "./comment-read";
import { type CommentTarget, nativeCommentPolicyKey } from "./comment-target";

export async function createDraftUpload(
  input: AttachActor & { request: CreateCommentDraftAttachmentRequest },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<CommentDraftAttachmentUpload, CommentAttachmentUploadError>> {
  const { target, viewer, request } = input;
  if (!(await canAttach(input))) {
    return Result.err(CommentErrorCode.CapabilityDenied);
  }
  const bucket = awsKeys().FILE_ATTACHMENTS_BUCKET;
  if (!bucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }
  const limited = await consumeAttachmentUploadLimit(
    target.organizationId,
    target.artifactId
  );
  if (!limited.ok) {
    return limited;
  }
  const attachmentId = uuidv7();
  const key = commentDraftAttachmentKey({
    organizationId: target.organizationId,
    attachmentId,
  });
  const expiresAt = new Date(
    Date.now() + ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS * 1000
  ).toISOString();
  const uploadUrl = await getSignedUploadUrl(
    key,
    request.mimeType,
    ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS,
    bucket,
    request.size,
    { bindContentType: true }
  );
  await withDb.tx(async (tx) => {
    await tx.commentAttachment.create({
      data: {
        id: attachmentId,
        artifactId: target.artifactId,
        draftOwnerId: viewer.userId,
        inline: true,
        name: request.name,
        mimeType: request.mimeType,
        size: request.size,
        bucket,
        key,
      },
      select: { id: true },
    });
    await recordWrite?.(tx, { target, commentId: null, changed: true });
  });
  return Result.ok({ attachmentId, uploadUrl, expiresAt });
}

export async function completeDraftUpload(
  input: AttachActor & { attachmentId: string },
  recordWrite?: RecordWriteInTransaction<CommentWritten>
): Promise<Result<CommentDraftAttachmentCompleted, CommentErrorCode>> {
  const { target, viewer, attachmentId } = input;
  if (!(await canAttach(input))) {
    return Result.err(CommentErrorCode.CapabilityDenied);
  }
  const where = ownDraftWhere(target, viewer, attachmentId);
  const draft = await withDb((db) =>
    db.commentAttachment.findFirst({
      where,
      select: { bucket: true, key: true, uploadedAt: true },
    })
  );
  if (!(draft?.bucket && draft.key)) {
    return Result.err(CommentErrorCode.NotFound);
  }
  if (
    draft.uploadedAt === null &&
    !(await headAttachmentObject(draft.key, draft.bucket))
  ) {
    return Result.err(CommentErrorCode.NotFound);
  }
  await withDb.tx(async (tx) => {
    const { count } = await tx.commentAttachment.updateMany({
      where: { ...where, uploadedAt: null },
      data: { uploadedAt: new Date() },
    });
    await recordWrite?.(tx, { target, commentId: null, changed: count > 0 });
  });
  return Result.ok({ attachmentId });
}

export async function resolveCommentAttachments(input: {
  viewer: CommentViewer;
  target: CommentTarget;
  attachmentIds: readonly string[];
}): Promise<ResolveInlineImagesResponse | null> {
  const { viewer, target } = input;
  const uniqueIds = [...new Set(input.attachmentIds)];
  const rows = await readServedTarget(target, (db) =>
    db.commentAttachment.findMany({
      where: {
        id: { in: uniqueIds },
        uploadedAt: { not: null },
        bucket: { not: null },
        key: { not: null },
        OR: [
          {
            comment: {
              deletedAt: null,
              thread: {
                organizationId: target.organizationId,
                artifactId: target.artifactId,
              },
            },
          },
          ownDraftWhere(target, viewer),
        ],
      },
      select: {
        id: true,
        name: true,
        mimeType: true,
        size: true,
        bucket: true,
        key: true,
      },
    })
  );
  if (rows === null) {
    return null;
  }
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const response: ResolveInlineImagesResponse = { images: [], skipped: [] };
  for (const attachmentId of uniqueIds) {
    const row = rowsById.get(attachmentId);
    if (!(row?.bucket && row.key)) {
      response.skipped.push({
        attachmentId,
        reason: InlineImageResolveSkipReason.NotFound,
      });
      continue;
    }
    if (!(row.mimeType && isImageMimeType(row.mimeType))) {
      response.skipped.push({
        attachmentId,
        reason: InlineImageResolveSkipReason.NotImage,
      });
      continue;
    }
    try {
      const signed = await signInlineImageDownload(row.key, row.bucket);
      response.images.push({
        attachmentId,
        url: signed.url,
        filename: row.name,
        mimeType: row.mimeType,
        sizeBytes: row.size ?? 0,
        expiresAt: signed.expiresAt,
      });
    } catch (error) {
      log.warn("[comment-attachments] Failed to sign an inline image URL", {
        organizationId: target.organizationId,
        artifactId: target.artifactId,
        attachmentId,
        error: error instanceof Error ? error.message : String(error),
      });
      response.skipped.push({
        attachmentId,
        reason: InlineImageResolveSkipReason.SigningFailed,
      });
    }
  }
  return response;
}

export async function lockBindableDrafts(
  tx: TransactionClient,
  input: {
    target: CommentTarget;
    viewer: CommentViewer;
    attachmentIds: readonly string[] | undefined;
  }
): Promise<Result<readonly string[], CommentErrorCode>> {
  const ids = [...new Set(input.attachmentIds ?? [])];
  if (ids.length === 0) {
    return Result.ok([]);
  }
  const { target, viewer } = input;
  const locked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id FROM comment_attachments a
    JOIN artifacts ar ON ar.id = a.artifact_id
    WHERE a.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
      AND a.comment_id IS NULL
      AND a.uploaded_at IS NOT NULL
      AND a.artifact_id = ${target.artifactId}::uuid
      AND ar.organization_id = ${target.organizationId}::uuid
      AND a.draft_owner_id = ${viewer.userId}::uuid
    FOR UPDATE OF a`);
  return locked.length === ids.length
    ? Result.ok(ids)
    : Result.err(CommentErrorCode.AttachmentNotBindable);
}

export async function bindLockedDrafts(
  tx: TransactionClient,
  input: {
    target: CommentTarget;
    viewer: CommentViewer;
    attachmentIds: readonly string[];
    commentId: string | null;
  }
): Promise<void> {
  if (input.attachmentIds.length === 0) {
    return;
  }
  if (input.commentId === null) {
    throw new Error("Comment attachment drafts need a written comment");
  }
  const { count } = await tx.commentAttachment.updateMany({
    where: {
      id: { in: [...input.attachmentIds] },
      uploadedAt: { not: null },
      ...ownDraftWhere(input.target, input.viewer),
    },
    data: { commentId: input.commentId },
  });
  if (count !== input.attachmentIds.length) {
    throw new Error(
      `Bound ${count} of ${input.attachmentIds.length} locked comment attachment drafts`
    );
  }
}

export function commentDraftAttachmentKey(input: {
  organizationId: string;
  attachmentId: string;
}): string {
  return `${COMMENT_ATTACHMENT_KEY_PREFIX}/${input.organizationId}/drafts/${input.attachmentId}`;
}

async function canAttach(input: AttachActor): Promise<boolean> {
  const policyKey = nativeCommentPolicyKey(
    input.target.artifactType,
    input.target.surface
  );
  const liveState = input.liveState ?? createCommentLiveState(input.viewer);
  for (const capability of [
    CommentCapability.CreateThread,
    CommentCapability.Reply,
  ]) {
    if (
      await isCapabilityAvailable(
        policyKey,
        capability,
        liveState,
        input.policies
      )
    ) {
      return true;
    }
  }
  return false;
}

function ownDraftWhere(
  target: CommentTarget,
  viewer: CommentViewer,
  attachmentId?: string
) {
  return {
    ...(attachmentId === undefined ? {} : { id: attachmentId }),
    commentId: null,
    artifactId: target.artifactId,
    draftOwnerId: viewer.userId,
    artifact: { organizationId: target.organizationId },
  } satisfies Prisma.CommentAttachmentWhereInput;
}

export type EditedInlineImages = {
  bind: readonly string[];
  drop: readonly string[];
};

export async function planEditedInlineImages(
  tx: TransactionClient,
  input: {
    target: CommentTarget;
    viewer: CommentViewer;
    commentId: string;
    attachmentIds: readonly string[] | undefined;
  }
): Promise<Result<EditedInlineImages, CommentErrorCode>> {
  if (input.attachmentIds === undefined) {
    return Result.ok({ bind: [], drop: [] });
  }
  const named = new Set(input.attachmentIds);
  const current = await tx.commentAttachment.findMany({
    where: { commentId: input.commentId, inline: true },
    select: { id: true },
  });
  const currentIds = new Set(current.map(({ id }) => id));
  const drafts = await lockBindableDrafts(tx, {
    target: input.target,
    viewer: input.viewer,
    attachmentIds: [...named].filter((id) => !currentIds.has(id)),
  });
  if (!drafts.ok) {
    return drafts;
  }
  return Result.ok({
    bind: drafts.value,
    drop: [...currentIds].filter((id) => !named.has(id)),
  });
}

export async function removeDroppedInlineImages(
  tx: TransactionClient,
  input: { commentId: string; drop: readonly string[] }
): Promise<StoredAttachmentObject[]> {
  if (input.drop.length === 0) {
    return [];
  }
  const where = {
    id: { in: [...input.drop] },
    commentId: input.commentId,
    inline: true,
  } satisfies Prisma.CommentAttachmentWhereInput;
  const rows = await tx.commentAttachment.findMany({
    where,
    select: { bucket: true, key: true },
  });
  await tx.commentAttachment.deleteMany({ where });
  return rows.flatMap(({ bucket, key }) =>
    bucket && key ? [{ bucket, key }] : []
  );
}
