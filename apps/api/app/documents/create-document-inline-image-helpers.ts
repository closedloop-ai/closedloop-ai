import {
  CreateDocumentErrorCode,
  type CreateDocumentErrorCode as CreateDocumentErrorCodeType,
  type CreatedDocumentInlineImage,
  type Document,
} from "@repo/api/src/types/document";
import type { CreatedDocumentVersionInlineImage } from "@repo/api/src/types/document-version";
import { withDb } from "@repo/database";
import { cleanupCreatedInlineImages } from "./document-inline-image-helpers";
import { sanitizeAndLog } from "./sanitize-content";

const LOG_SCOPE = "[document-service]";

export const createDocumentInlineImageErrorCodes = {
  DuplicateInlineImagePlaceholder:
    CreateDocumentErrorCode.DuplicateInlineImagePlaceholder,
  ExpandedContentTooLarge: CreateDocumentErrorCode.ExpandedContentTooLarge,
  MissingInlineImagePlaceholder:
    CreateDocumentErrorCode.MissingInlineImagePlaceholder,
  OverlappingInlineImagePlaceholder:
    CreateDocumentErrorCode.OverlappingInlineImagePlaceholder,
} as const;

export type InlineImageDocumentCleanupResult = {
  documentFailed: boolean;
  documentSkipped: boolean;
  failed: boolean;
  failedAttachmentCount: number;
};

export async function updateInitialDocumentVersionContent(
  documentId: string,
  organizationId: string,
  content: string
): Promise<string | null> {
  try {
    const sanitizedContent = sanitizeAndLog(content, documentId);
    return await withDb.tx(async (tx) => {
      const documentDetail = await tx.documentDetail.findFirst({
        where: { artifactId: documentId, artifact: { organizationId } },
        select: { artifactId: true },
      });
      if (!documentDetail) {
        return null;
      }

      const updated = await tx.documentVersion.updateMany({
        where: { documentId, version: 1 },
        data: { content: sanitizedContent },
      });
      return updated.count === 1 ? sanitizedContent : null;
    });
  } catch {
    return null;
  }
}

export async function cleanupFailedInlineImageDocument({
  createdDocument,
  createdImages,
  organizationId,
  reason,
  userId,
  deleteDocument,
}: {
  createdDocument: Document;
  createdImages: CreatedDocumentVersionInlineImage[];
  organizationId: string;
  reason: CreateDocumentErrorCodeType;
  userId: string;
  deleteDocument: (
    documentId: string,
    organizationId: string
  ) => Promise<boolean>;
}): Promise<InlineImageDocumentCleanupResult> {
  const attachmentCleanup = await cleanupCreatedInlineImages({
    createdImages,
    documentId: createdDocument.id,
    logScope: LOG_SCOPE,
    organizationId,
    reason,
    userId,
  });
  if (attachmentCleanup.failedCount > 0) {
    return {
      documentFailed: false,
      documentSkipped: true,
      failed: true,
      failedAttachmentCount: attachmentCleanup.failedCount,
    };
  }

  const documentDeleted = await deleteDocument(
    createdDocument.id,
    organizationId
  );
  const documentFailed = !documentDeleted;
  return {
    documentFailed,
    documentSkipped: false,
    failed: attachmentCleanup.failedCount > 0 || documentFailed,
    failedAttachmentCount: attachmentCleanup.failedCount,
  };
}

export function toCreatedDocumentInlineImage(
  inlineImage: CreatedDocumentVersionInlineImage
): CreatedDocumentInlineImage {
  return {
    attachmentId: inlineImage.attachmentId,
    attachmentRef: inlineImage.attachmentRef,
    markdownImage: inlineImage.markdownImage,
    placeholder: inlineImage.placeholder,
  };
}
