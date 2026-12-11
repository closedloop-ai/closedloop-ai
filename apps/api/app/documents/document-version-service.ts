import { createHash } from "node:crypto";
import type { DocumentDetail } from "@repo/api/src/types/document";
import {
  CreateDocumentVersionErrorCode,
  type CreateDocumentVersionErrorCode as CreateDocumentVersionErrorCodeType,
  type CreateDocumentVersionInlineImageInput,
  type CreatedDocumentVersionInlineImage,
  type DocumentVersion,
  MAX_DOCUMENT_VERSION_INLINE_EXPANDED_CONTENT_CHARS,
} from "@repo/api/src/types/document-version";
import {
  Result,
  type Result as ServiceResult,
} from "@repo/api/src/types/result";
import { ArtifactType, type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  cancelPublishLatestTx,
  enqueuePublishLatestTx,
} from "@/app/doc-sync/internal/publish-latest-queue";
import { githubIssueMutationService } from "@/app/integrations/github/issue-sync/issue-mutation-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import {
  buildCreatedInlineImage,
  cleanupCreatedInlineImages,
  createInlineImageAttachmentSafely,
  replaceInlineImagePlaceholders,
  validateInlineImagesBeforeSideEffects,
} from "./document-inline-image-helpers";
import { indexDocumentProjection } from "./document-service";
import { withDocumentStatusMutation } from "./document-status-mutation-capability";
import { documentIncludeWithUser, toDocument } from "./document-utils";
import type { CreateInlineImageAttachmentError } from "./inline-image-attachment-contract";
import { sanitizeAndLog } from "./sanitize-content";

export type VersionCreatedInfo = {
  documentId: string;
  versionNumber: number;
  contentDigestBefore: string | null;
  contentDigestAfter: string | null;
  contentChanged: boolean;
};

export type RecordVersionCreated = (
  tx: TransactionClient,
  info: VersionCreatedInfo
) => Promise<void>;

export type VersionWriteOptions = {
  sourceIssueImport?: boolean;
  publishLatest?: boolean;
};

export const documentVersionService = {
  async getLatest(documentId: string): Promise<DocumentVersion | null> {
    const detail = await withDb((db) =>
      db.documentDetail.findUnique({
        where: {
          artifactId: documentId,
          artifact: { is: sourceVisibleArtifactWhere() },
        },
        select: { latestVersion: true },
      })
    );

    if (!detail) {
      return null;
    }

    return withDb((db) =>
      db.documentVersion.findUnique({
        where: {
          documentDetail: { artifact: { is: sourceVisibleArtifactWhere() } },
          documentId_version: {
            documentId,
            version: detail.latestVersion,
          },
        },
      })
    );
  },

  getByVersion(
    documentId: string,
    version: number
  ): Promise<DocumentVersion | null> {
    return withDb((db) =>
      db.documentVersion.findUnique({
        where: {
          documentDetail: { artifact: { is: sourceVisibleArtifactWhere() } },
          documentId_version: { documentId, version },
        },
      })
    );
  },

  getByVersionId(
    documentId: string,
    organizationId: string,
    versionId: string
  ): Promise<DocumentVersion | null> {
    return withDb((db) =>
      db.documentVersion.findFirst({
        where: {
          documentId,
          id: versionId,
          documentDetail: {
            artifact: {
              organizationId,
              AND: [sourceVisibleArtifactWhere(organizationId)],
            },
          },
        },
      })
    );
  },

  listVersions(documentId: string): Promise<DocumentVersionListItem[]> {
    return withDb((db) =>
      db.documentVersion.findMany({
        where: {
          documentId,
          documentDetail: { artifact: { is: sourceVisibleArtifactWhere() } },
        },
        select: {
          id: true,
          documentId: true,
          version: true,
          createdById: true,
          createdAt: true,
        },
        orderBy: { version: "desc" },
      })
    );
  },

  createVersion(
    documentId: string,
    organizationId: string,
    userId: string | null,
    content: string | null,
    recordVersion?: RecordVersionCreated,
    options: VersionWriteOptions = {}
  ): Promise<DocumentVersion | null> {
    return withDb.tx(async (tx) => {
      const detail = await tx.documentDetail.findFirst({
        where: { artifactId: documentId, artifact: { organizationId } },
        select: { artifactId: true },
      });

      if (!detail) {
        return null;
      }

      const updatedDetail = await tx.documentDetail.update({
        where: { artifactId: documentId },
        data: { latestVersion: { increment: 1 } },
        select: { latestVersion: true },
      });

      const nextVersion = updatedDetail.latestVersion;
      const sanitizedContent = sanitizeAndLog(content, documentId);

      const version = await tx.documentVersion.create({
        data: {
          documentId,
          version: nextVersion,
          content: sanitizedContent,
          createdById: userId,
        },
      });

      await tx.artifact.update({
        where: { id: documentId },
        data: { updatedAt: new Date() },
        select: { id: true },
      });

      if (!options.sourceIssueImport) {
        await githubIssueMutationService.enqueue(
          organizationId,
          documentId,
          userId
        );
      }
      const publishRequest = { organizationId, artifactId: documentId };
      if (options.publishLatest) {
        await enqueuePublishLatestTx(tx, publishRequest);
      } else {
        await cancelPublishLatestTx(tx, publishRequest);
      }

      if (recordVersion) {
        const previous = await tx.documentVersion.findFirst({
          where: { documentId, version: nextVersion - 1 },
          select: { content: true },
        });
        const contentDigestBefore = contentDigest(previous?.content ?? null);
        const contentDigestAfter = contentDigest(sanitizedContent);
        await recordVersion(tx, {
          documentId,
          versionNumber: nextVersion,
          contentDigestBefore,
          contentDigestAfter,
          contentChanged: contentDigestBefore !== contentDigestAfter,
        });
      }

      return version;
    });
  },

  async createNewVersion(
    id: string,
    organizationId: string,
    userId: string | null,
    content: string,
    recordVersion?: RecordVersionCreated,
    options: VersionWriteOptions = {}
  ): Promise<DocumentDetail | null> {
    const detail = await withDb.tx(async (tx) => {
      const newVersion = await documentVersionService.createVersion(
        id,
        organizationId,
        userId,
        content,
        recordVersion,
        options
      );

      const artifact = await tx.artifact.findUnique({
        where: { id, organizationId },
        include: documentIncludeWithUser,
      });

      if (artifact?.type !== ArtifactType.DOCUMENT || !newVersion) {
        return null;
      }
      return withDocumentStatusMutation({
        ...toDocument(artifact),
        latestVersionContent: newVersion.content,
        version: newVersion,
      });
    });

    if (detail) {
      if (!options.sourceIssueImport) {
        scheduleGitHubIssueSync(organizationId);
      }
      indexDocumentProjection(detail, detail.latestVersionContent);
    }
    return detail;
  },

  async createNewVersionWithInlineImages(
    id: string,
    organizationId: string,
    userId: string,
    content: string,
    inlineImages: CreateDocumentVersionInlineImageInput[],
    recordVersion?: RecordVersionCreated,
    options: VersionWriteOptions = {}
  ): Promise<CreateDocumentVersionWithInlineImagesResult> {
    const placeholderValidation = validateInlineImagesBeforeSideEffects(
      content,
      inlineImages,
      {
        DuplicateInlineImagePlaceholder:
          CreateDocumentVersionErrorCode.DuplicateInlineImagePlaceholder,
        ExpandedContentTooLarge:
          CreateDocumentVersionErrorCode.ExpandedContentTooLarge,
        MissingInlineImagePlaceholder:
          CreateDocumentVersionErrorCode.MissingInlineImagePlaceholder,
        OverlappingInlineImagePlaceholder:
          CreateDocumentVersionErrorCode.OverlappingInlineImagePlaceholder,
      },
      MAX_DOCUMENT_VERSION_INLINE_EXPANDED_CONTENT_CHARS
    );
    if (!placeholderValidation.ok) {
      return Result.err(placeholderValidation.error);
    }

    const createdImages: CreatedDocumentVersionInlineImage[] = [];
    for (const inlineImage of inlineImages) {
      const imageResult = await createInlineImageAttachmentSafely({
        documentId: id,
        failureReason: CreateDocumentVersionErrorCode.InlineImageCreationFailed,
        inlineImage,
        logScope: "[document-version-service]",
        organizationId,
        userId,
      });
      if (!imageResult.ok) {
        const cleanup = await cleanupCreatedInlineImages({
          createdImages,
          documentId: id,
          logScope: "[document-version-service]",
          organizationId,
          reason: CreateDocumentVersionErrorCode.InlineImageCreationFailed,
          userId,
        });
        return Result.err({
          cleanupFailed: cleanup.failedCount > 0,
          cleanupFailedCount: cleanup.failedCount,
          code: CreateDocumentVersionErrorCode.InlineImageCreationFailed,
          inlineImageError: imageResult.error,
          placeholder: inlineImage.placeholder,
        });
      }

      createdImages.push(
        buildCreatedInlineImage(imageResult.value, inlineImage)
      );
    }

    const versionContent = replaceInlineImagePlaceholders(
      content,
      createdImages
    );

    try {
      const document = await documentVersionService.createNewVersion(
        id,
        organizationId,
        userId,
        versionContent,
        recordVersion,
        options
      );
      if (!document) {
        const cleanup = await cleanupCreatedInlineImages({
          createdImages,
          documentId: id,
          logScope: "[document-version-service]",
          organizationId,
          reason: CreateDocumentVersionErrorCode.DocumentNotFound,
          userId,
        });
        return Result.err({
          cleanupFailed: cleanup.failedCount > 0,
          cleanupFailedCount: cleanup.failedCount,
          code: CreateDocumentVersionErrorCode.DocumentNotFound,
        });
      }
      return Result.ok({
        document,
        inlineImages: createdImages,
        versionContent,
      });
    } catch (error) {
      const cleanup = await cleanupCreatedInlineImages({
        createdImages,
        documentId: id,
        logScope: "[document-version-service]",
        organizationId,
        reason: CreateDocumentVersionErrorCode.VersionCreationFailed,
        userId,
      });
      log.error("[document-version-service] Inline image version failed", {
        cleanupFailedCount: cleanup.failedCount,
        documentId: id,
        error: getSafeVersionErrorMessage(error),
        organizationId,
        reason: CreateDocumentVersionErrorCode.VersionCreationFailed,
      });
      return Result.err({
        cleanupFailed: cleanup.failedCount > 0,
        cleanupFailedCount: cleanup.failedCount,
        code: CreateDocumentVersionErrorCode.VersionCreationFailed,
      });
    }
  },
};

export type CreateDocumentVersionError = {
  code: CreateDocumentVersionErrorCodeType;
  placeholder?: string;
  inlineImageError?: CreateInlineImageAttachmentError;
  cleanupFailed?: boolean;
  cleanupFailedCount?: number;
  estimatedContentChars?: number;
  maxContentChars?: number;
  requestBodyBytes?: number;
  maxBytes?: number;
};

type CreateDocumentVersionWithInlineImagesResult = ServiceResult<
  {
    document: DocumentDetail;
    versionContent: string;
    inlineImages: CreatedDocumentVersionInlineImage[];
  },
  CreateDocumentVersionError
>;

function getSafeVersionErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type DocumentVersionListItem = Pick<
  DocumentVersion,
  "id" | "documentId" | "version" | "createdById" | "createdAt"
>;

function contentDigest(content: string | null): string | null {
  return content === null
    ? null
    : createHash("sha256").update(content, "utf8").digest("hex");
}
