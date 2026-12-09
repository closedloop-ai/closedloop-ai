import "server-only";
import { createId } from "@paralleldrive/cuid2";
import type {
  AttachmentByteBudgetExceededError,
  AttachmentDownloadResponse,
  AttachmentPurpose as AttachmentPurposeType,
  AttachmentUploadError as AttachmentUploadErrorType,
  CreateAttachmentResponse,
  FileAttachment,
  ResolveInlineImagesResponse,
} from "@repo/api/src/types/attachment";
import {
  AttachmentPurpose,
  AttachmentPurposeSelector,
  type AttachmentPurposeSelector as AttachmentPurposeSelectorType,
  InlineImageResolveSkipReason,
  isImageMimeType,
  MAX_ATTACHMENT_FILE_SIZE_BYTES,
} from "@repo/api/src/types/attachment";
import {
  Result,
  type Result as ServiceResult,
} from "@repo/api/src/types/result";
import {
  deleteArtifact,
  getSignedDownloadUrl,
  getSignedDownloadUrlWithDisposition,
  getSignedUploadUrl,
  resolveS3Credentials,
} from "@repo/aws";
import { keys as awsKeys } from "@repo/aws/keys";
import { ArtifactType, withDb } from "@repo/database";
import { BoundedMap } from "@repo/lib/bounded-map";
import { log } from "@repo/observability/log";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { writeWithinDocumentAttachmentByteBudget } from "./attachment-byte-budget";
import {
  ATTACHMENT_UPLOAD_LIMIT_BUCKET,
  ATTACHMENT_UPLOAD_LIMIT_MAX_REQUESTS,
  ATTACHMENT_UPLOAD_LIMIT_WINDOW_MS,
  consumeAttachmentUploadLimitThen,
} from "./attachment-upload-rate-limit";

export function toFileAttachment(record: {
  id: string;
  artifactId: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
  createdById: string;
  purpose?: string | null;
}): FileAttachment {
  return {
    id: record.id,
    artifactId: record.artifactId ?? "",
    filename: record.filename,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt.toISOString(),
    createdById: record.createdById,
    purpose: normalizeAttachmentPurpose(record.purpose),
  };
}

export async function requireDocument(
  documentId: string,
  organizationId: string
): Promise<{ id: string }> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: {
        id: documentId,
        organizationId,
        type: ArtifactType.DOCUMENT,
      },
      select: { id: true },
    })
  );

  if (!artifact) {
    throw new Error(DOCUMENT_NOT_FOUND_ERROR);
  }
  return artifact;
}

async function populatePreviewUrls(
  records: Array<{ id: string; mimeType: string; key: string; bucket: string }>,
  attachments: FileAttachment[]
): Promise<void> {
  const imageRecords = records.filter((r) => isImageMimeType(r.mimeType));
  if (imageRecords.length === 0) {
    return;
  }

  const previewUrls = await Promise.all(
    imageRecords.map(async (r) => ({
      id: r.id,
      url: await getCachedSignedDownloadUrl(
        r.key,
        SIGNED_URL_EXPIRY_SECONDS,
        r.bucket
      ).catch(() => undefined),
    }))
  );
  const urlMap = new Map(
    previewUrls.filter((p) => p.url).map((p) => [p.id, p.url])
  );
  for (const attachment of attachments) {
    const url = urlMap.get(attachment.id);
    if (url) {
      attachment.previewUrl = url;
    }
  }
}

const SIGNED_URL_EXPIRY_SECONDS = 3600;
const SIGNED_URL_CACHE_SAFETY_MARGIN_MS = 5 * 60 * 1000;
const SIGNED_URL_CACHE_MAX_ENTRIES = 10_000;
export const ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS = 900;
export const INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR =
  "Invalid inline attachment upload";
export const ATTACHMENT_NOT_FOUND_ERROR = "Attachment not found";
export const DOCUMENT_NOT_FOUND_ERROR = "Document not found";

export const ATTACHMENT_LISTING_MAX_FILES = 200;

type ResolvableInlineImageRecord = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  key: string;
  bucket: string;
  purpose: string | null;
};

type RequestUploadResult = ServiceResult<
  CreateAttachmentResponse,
  AttachmentUploadErrorType | AttachmentByteBudgetExceededError
>;

export const DeleteAttachmentErrorCode = {
  AttachmentNotFound: "attachment_not_found",
  DocumentNotFound: "document_not_found",
  NotOwned: "not_owned",
} as const;

export type DeleteAttachmentErrorCode =
  (typeof DeleteAttachmentErrorCode)[keyof typeof DeleteAttachmentErrorCode];

export type DeleteAttachmentError = {
  code: DeleteAttachmentErrorCode;
};

type DeleteAttachmentResult = ServiceResult<void, DeleteAttachmentError>;

type DeleteAttachmentOptions = {
  requireCreatorOwnership?: boolean;
};

type AttachmentDeleteRecord = {
  bucket: string;
  createdById: string;
  key: string;
};

function normalizeAttachmentPurpose(
  purpose: string | null | undefined
): AttachmentPurposeType {
  return purpose === AttachmentPurpose.Inline
    ? AttachmentPurpose.Inline
    : AttachmentPurpose.Context;
}

function buildPurposeWhere(purpose: AttachmentPurposeSelectorType) {
  if (purpose === AttachmentPurposeSelector.All) {
    return {};
  }
  return { purpose };
}

function getSafeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function isDocumentNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.message === DOCUMENT_NOT_FOUND_ERROR;
}

function getInlineUploadRejectionReason(
  mimeType: string,
  sizeBytes: number
): string {
  if (!isImageMimeType(mimeType)) {
    return "unsupported_mime";
  }
  if (sizeBytes > MAX_ATTACHMENT_FILE_SIZE_BYTES) {
    return "file_too_large";
  }
  return "invalid_inline_upload";
}

function countInlineImageSkipReasons(
  skipped: ResolveInlineImagesResponse["skipped"]
): Record<string, number> {
  return skipped.reduce<Record<string, number>>((counts, item) => {
    counts[item.reason] = (counts[item.reason] ?? 0) + 1;
    return counts;
  }, {});
}

function assertInlineUploadIsAllowed({
  documentId,
  mimeType,
  purpose,
  sizeBytes,
}: {
  documentId: string;
  mimeType: string;
  purpose: AttachmentPurposeType;
  sizeBytes: number;
}): void {
  if (purpose !== AttachmentPurpose.Inline) {
    return;
  }
  if (
    !(isImageMimeType(mimeType) && sizeBytes <= MAX_ATTACHMENT_FILE_SIZE_BYTES)
  ) {
    log.warn("[attachments-service] Inline attachment upload rejected", {
      documentId,
      mimeType,
      purpose,
      reason: getInlineUploadRejectionReason(mimeType, sizeBytes),
      sizeBytes,
    });
    throw new Error(INVALID_INLINE_ATTACHMENT_UPLOAD_ERROR);
  }
}

type CachedSignedDownloadUrl = { url: string; expiresAtMs: number };

const signedDownloadUrlCache = new BoundedMap<string, CachedSignedDownloadUrl>(
  SIGNED_URL_CACHE_MAX_ENTRIES
);

async function getCachedSignedDownloadEntry(
  key: string,
  expiresInSeconds: number,
  bucket: string
): Promise<CachedSignedDownloadUrl> {
  const cacheKey = JSON.stringify([bucket, expiresInSeconds, key]);
  const now = Date.now();

  const cached = signedDownloadUrlCache.get(cacheKey);
  if (cached && cached.expiresAtMs - SIGNED_URL_CACHE_SAFETY_MARGIN_MS > now) {
    return cached;
  }

  const url = await getSignedDownloadUrl(key, expiresInSeconds, bucket);
  const entry: CachedSignedDownloadUrl = {
    url,
    expiresAtMs: now + expiresInSeconds * 1000,
  };
  signedDownloadUrlCache.set(cacheKey, entry);
  return entry;
}

async function getCachedSignedDownloadUrl(
  key: string,
  expiresInSeconds: number,
  bucket: string
): Promise<string> {
  const entry = await getCachedSignedDownloadEntry(
    key,
    expiresInSeconds,
    bucket
  );
  return entry.url;
}

export const attachmentsService = {
  requestDirectUpload(
    documentId: string,
    organizationId: string,
    userId: string,
    filename: string,
    mimeType: string,
    sizeBytes: number,
    purpose: AttachmentPurposeType = AttachmentPurpose.Context,
    recordCreated?: RecordWriteInTransaction<{ attachmentId: string }>
  ): Promise<RequestUploadResult> {
    return requestLimitedUpload({
      documentId,
      filename,
      mimeType,
      organizationId,
      purpose,
      recordCreated,
      sizeBytes,
      userId,
    });
  },

  async listByDocument(
    documentId: string,
    organizationId: string,
    purpose: AttachmentPurposeSelectorType = AttachmentPurposeSelector.Context
  ): Promise<FileAttachment[]> {
    await requireDocument(documentId, organizationId);

    const records = await withDb((db) =>
      db.fileAttachment.findMany({
        where: {
          artifactId: documentId,
          artifact: { organizationId },
          ...buildPurposeWhere(purpose),
        },
        orderBy: { createdAt: "desc" },
        take: ATTACHMENT_LISTING_MAX_FILES,
        select: ATTACHMENT_LISTING_SELECT,
      })
    );

    const attachments = records.map(toFileAttachment);
    await populatePreviewUrls(records, attachments);
    return attachments;
  },

  async getDownloadUrl(
    documentId: string,
    organizationId: string,
    attachmentId: string
  ): Promise<AttachmentDownloadResponse> {
    await requireDocument(documentId, organizationId);

    const attachment = await withDb((db) =>
      db.fileAttachment.findFirst({
        where: { id: attachmentId, artifactId: documentId },
        select: { bucket: true, filename: true, key: true },
      })
    );

    if (!attachment) {
      throw new Error(ATTACHMENT_NOT_FOUND_ERROR);
    }

    const downloadUrl = await getSignedDownloadUrlWithDisposition(
      attachment.key,
      attachment.filename,
      3600,
      attachment.bucket
    );

    return { downloadUrl };
  },

  async deleteAttachment(
    documentId: string,
    organizationId: string,
    actorUserId: string,
    attachmentId: string,
    options: DeleteAttachmentOptions = {},
    recordDeleted?: RecordWriteInTransaction<{ attachmentId: string }>
  ): Promise<DeleteAttachmentResult> {
    try {
      await requireDocument(documentId, organizationId);
    } catch (error) {
      if (isDocumentNotFoundError(error)) {
        return Result.err({
          code: DeleteAttachmentErrorCode.DocumentNotFound,
        });
      }
      throw error;
    }

    const result = await withDb.tx(async (tx) => {
      const record = await tx.fileAttachment.findFirst({
        where: { id: attachmentId, artifactId: documentId },
        select: { bucket: true, createdById: true, key: true },
      });

      if (!record) {
        return Result.err<AttachmentDeleteRecord, DeleteAttachmentError>({
          code: DeleteAttachmentErrorCode.AttachmentNotFound,
        });
      }

      if (
        options.requireCreatorOwnership === true &&
        record.createdById !== actorUserId
      ) {
        return Result.err<AttachmentDeleteRecord, DeleteAttachmentError>({
          code: DeleteAttachmentErrorCode.NotOwned,
        });
      }

      const deleted = await tx.fileAttachment.deleteMany({
        where: {
          artifactId: documentId,
          id: attachmentId,
          ...(options.requireCreatorOwnership === true
            ? { createdById: actorUserId }
            : {}),
        },
      });
      if (deleted.count === 0) {
        return Result.err<AttachmentDeleteRecord, DeleteAttachmentError>({
          code: DeleteAttachmentErrorCode.AttachmentNotFound,
        });
      }
      await recordDeleted?.(tx, { attachmentId });
      return Result.ok<AttachmentDeleteRecord, DeleteAttachmentError>(record);
    });

    if (result.ok === false) {
      return result;
    }

    const attachment = result.value;
    try {
      await deleteArtifact(attachment.key, attachment.bucket);
    } catch (error) {
      log.error("[attachments-service] Failed to delete S3 object", {
        attachmentId,
        documentId,
        error: getSafeErrorMessage(error),
        organizationId,
      });
    }
    return Result.ok(undefined);
  },

  async resolveInlineImages(
    documentId: string,
    organizationId: string,
    attachmentIds: string[]
  ): Promise<ResolveInlineImagesResponse> {
    const uniqueIds = [...new Set(attachmentIds)];
    const resolveMetadata = {
      documentId,
      requestedCount: attachmentIds.length,
      uniqueCount: uniqueIds.length,
    };
    log.info(
      "[attachments-service] Inline image resolve request started",
      resolveMetadata
    );

    try {
      await requireDocument(documentId, organizationId);
    } catch (error) {
      if (isDocumentNotFoundError(error)) {
        log.warn(
          "[attachments-service] Inline image resolve document not found",
          {
            ...resolveMetadata,
            reason: "document_not_found",
          }
        );
      }
      throw error;
    }

    if (uniqueIds.length === 0) {
      log.info("[attachments-service] Inline image resolve request completed", {
        ...resolveMetadata,
        resolvedCount: 0,
        skippedCount: 0,
        skipReasonCounts: {},
      });
      return { images: [], skipped: [] };
    }

    let records: unknown[];
    try {
      records = await withDb((db) =>
        db.fileAttachment.findMany({
          where: {
            id: { in: uniqueIds },
            artifactId: documentId,
            artifact: { organizationId },
          },
          select: {
            id: true,
            filename: true,
            mimeType: true,
            sizeBytes: true,
            key: true,
            bucket: true,
            purpose: true,
          },
        })
      );
    } catch (error) {
      log.error("[attachments-service] Inline image resolve request failed", {
        ...resolveMetadata,
        error: getSafeErrorMessage(error),
        reason: "attachment_lookup_failed",
      });
      throw error;
    }

    const recordsById = new Map(
      (records as ResolvableInlineImageRecord[]).map((record) => [
        record.id,
        record,
      ])
    );
    const images: ResolveInlineImagesResponse["images"] = [];
    const skipped: ResolveInlineImagesResponse["skipped"] = [];

    for (const attachmentId of uniqueIds) {
      const record = recordsById.get(attachmentId);
      if (!record) {
        skipped.push({
          attachmentId,
          reason: InlineImageResolveSkipReason.NotFound,
        });
        continue;
      }

      if (
        normalizeAttachmentPurpose(record.purpose) !== AttachmentPurpose.Inline
      ) {
        skipped.push({
          attachmentId,
          reason: InlineImageResolveSkipReason.NotInline,
        });
        continue;
      }

      if (!isImageMimeType(record.mimeType)) {
        skipped.push({
          attachmentId,
          reason: InlineImageResolveSkipReason.NotImage,
        });
        continue;
      }

      try {
        const signed = await signInlineImageDownload(record.key, record.bucket);
        images.push({
          attachmentId,
          url: signed.url,
          filename: record.filename,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          expiresAt: signed.expiresAt,
        });
      } catch (error) {
        log.warn("[attachments-service] Failed to resolve inline image URL", {
          attachmentId,
          documentId,
          error: getSafeErrorMessage(error),
          mimeType: record.mimeType,
          purpose: normalizeAttachmentPurpose(record.purpose),
          reason: InlineImageResolveSkipReason.SigningFailed,
          sizeBytes: record.sizeBytes,
        });
        skipped.push({
          attachmentId,
          reason: InlineImageResolveSkipReason.SigningFailed,
        });
      }
    }

    log.info("[attachments-service] Inline image resolve request completed", {
      ...resolveMetadata,
      resolvedCount: images.length,
      skippedCount: skipped.length,
      skipReasonCounts: countInlineImageSkipReasons(skipped),
    });

    return { images, skipped };
  },
};

async function requestLimitedUpload({
  documentId,
  filename,
  mimeType,
  organizationId,
  purpose,
  recordCreated,
  sizeBytes,
  userId,
}: {
  documentId: string;
  organizationId: string;
  userId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  purpose: AttachmentPurposeType;
  recordCreated?: RecordWriteInTransaction<{ attachmentId: string }>;
}): Promise<RequestUploadResult> {
  const inlineUploadMetadata = {
    documentId,
    mimeType,
    purpose,
    sizeBytes,
  };
  const isInlineUpload = purpose === AttachmentPurpose.Inline;
  if (isInlineUpload) {
    log.info(
      "[attachments-service] Inline attachment upload request started",
      inlineUploadMetadata
    );
  }

  assertInlineUploadIsAllowed({
    documentId,
    mimeType,
    purpose,
    sizeBytes,
  });

  const bucket = awsKeys().FILE_ATTACHMENTS_BUCKET;
  if (!bucket) {
    if (isInlineUpload) {
      log.error(
        "[attachments-service] Inline attachment upload missing storage bucket",
        {
          ...inlineUploadMetadata,
          reason: "missing_file_attachments_bucket",
        }
      );
    }
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  try {
    await requireDocument(documentId, organizationId);
  } catch (error) {
    if (isDocumentNotFoundError(error)) {
      log.warn("[attachments-service] Attachment upload document not found", {
        ...inlineUploadMetadata,
        reason: "document_not_found",
      });
    }
    throw error;
  }

  const signingFailureMetadata = isInlineUpload
    ? inlineUploadMetadata
    : undefined;
  // Limiting, signing and the budgeted row write share the limiter's one
  // transaction, so the upload opens no transaction main did not (ISS-12552).
  // Credentials resolve first, so the presign under the limiter's row lock is
  // local signing only.
  await logInlineSigningFailure(resolveS3Credentials, signingFailureMetadata);
  const stored = await consumeAttachmentUploadLimitThen(
    organizationId,
    documentId,
    async () => {
      const signed = await logInlineSigningFailure(
        () =>
          signDocumentAttachmentUpload({
            bucket,
            documentId,
            mimeType,
            organizationId,
            sizeBytes,
          }),
        signingFailureMetadata
      );
      const written = await writeWithinDocumentAttachmentByteBudget(
        { documentId, organizationId, sizeBytes },
        () =>
          writeRecorded(
            recordCreated,
            () =>
              storeDocumentAttachmentRow({
                bucket,
                documentId,
                filename,
                key: signed.key,
                mimeType,
                purpose,
                sizeBytes,
                userId,
              }),
            (id) => ({ attachmentId: id })
          )
      );
      return written.ok
        ? Result.ok<SignedAttachmentRow, AttachmentByteBudgetExceededError>({
            id: written.value,
            signed,
          })
        : Result.err<SignedAttachmentRow, AttachmentByteBudgetExceededError>(
            written.error
          );
    }
  );
  if (stored.ok === false) {
    return Result.err(stored.error);
  }
  const { key, uploadUrl, expiresAt } = stored.value.signed;
  const created = { id: stored.value.id };

  if (isInlineUpload) {
    log.info("[attachments-service] Inline attachment upload request created", {
      ...inlineUploadMetadata,
      attachmentId: created.id,
    });
  }

  return Result.ok({ attachmentId: created.id, uploadUrl, key, expiresAt });
}

export type InlineImageAttachmentPersistenceRecord = Parameters<
  typeof toFileAttachment
>[0];

export const FILE_ATTACHMENT_API_SELECT = {
  id: true,
  artifactId: true,
  filename: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
  createdById: true,
  purpose: true,
} as const satisfies Record<keyof InlineImageAttachmentPersistenceRecord, true>;

const ATTACHMENT_LISTING_SELECT = {
  ...FILE_ATTACHMENT_API_SELECT,
  bucket: true,
  key: true,
} as const;

export const attachmentServiceInternalsForTesting = {
  ATTACHMENT_UPLOAD_LIMIT_BUCKET,
  ATTACHMENT_UPLOAD_LIMIT_MAX_REQUESTS,
  ATTACHMENT_UPLOAD_LIMIT_WINDOW_MS,
  clearSignedDownloadUrlCache: () => signedDownloadUrlCache.clear(),
};

type SignedAttachmentUpload = {
  key: string;
  uploadUrl: string;
  expiresAt: string;
};

async function signDocumentAttachmentUpload(input: {
  bucket: string;
  organizationId: string;
  documentId: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<SignedAttachmentUpload> {
  const key = `attachments/${input.organizationId}/${input.documentId}/${createId()}`;
  const expiresAt = new Date(
    Date.now() + ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS * 1000
  ).toISOString();
  const uploadUrl = await getSignedUploadUrl(
    key,
    input.mimeType,
    ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS,
    input.bucket,
    input.sizeBytes
  );
  return { key, uploadUrl, expiresAt };
}

async function storeDocumentAttachmentRow(input: {
  documentId: string;
  bucket: string;
  key: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  userId: string;
  purpose: AttachmentPurposeType;
}): Promise<string> {
  const row = await withDb((db) =>
    db.fileAttachment.create({
      data: {
        artifactId: input.documentId,
        bucket: input.bucket,
        key: input.key,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        createdById: input.userId,
        purpose: input.purpose,
      },
      select: { id: true },
    })
  );
  return row.id;
}

export async function signInlineImageDownload(
  key: string,
  bucket: string
): Promise<{ url: string; expiresAt: string }> {
  const signed = await getCachedSignedDownloadEntry(
    key,
    SIGNED_URL_EXPIRY_SECONDS,
    bucket
  );
  return {
    url: signed.url,
    expiresAt: new Date(signed.expiresAtMs).toISOString(),
  };
}

async function logInlineSigningFailure<T>(
  sign: () => Promise<T>,
  inlineUploadMetadata: Record<string, unknown> | undefined
): Promise<T> {
  try {
    return await sign();
  } catch (error) {
    if (inlineUploadMetadata) {
      log.error(
        "[attachments-service] Inline attachment upload signing failed",
        {
          ...inlineUploadMetadata,
          error: getSafeErrorMessage(error),
          reason: "signing_failed",
        }
      );
    }
    throw error;
  }
}

type SignedAttachmentRow = { id: string; signed: SignedAttachmentUpload };
