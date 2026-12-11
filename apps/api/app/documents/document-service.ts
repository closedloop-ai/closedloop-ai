import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import type { JsonObject } from "@repo/api/src/types/common";
import {
  type ArtifactRepositorySnapshot,
  BATCH_META_MAX_SLUGS,
  CreateDocumentErrorCode,
  type CreateDocumentErrorCode as CreateDocumentErrorCodeType,
  type CreateDocumentInlineImageInput,
  type CreateDocumentInput,
  type CreatedDocumentInlineImage,
  type Document,
  type DocumentMeta,
  type DocumentMetaMap,
  DocumentType,
  type DocumentWithProject,
  fallbackStatusForSubtype,
  isProjectOptionalDocumentType,
  MAX_CREATE_DOCUMENT_INLINE_EXPANDED_CONTENT_CHARS,
  normalizeDocumentType,
  type RepositorySelectionInput,
  SnapshotSource,
  statusOptionsForSubtype,
  type UpdateDocumentInput,
} from "@repo/api/src/types/document";
import type { CreatedDocumentVersionInlineImage } from "@repo/api/src/types/document-version";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import {
  Result,
  type Result as ServiceResult,
} from "@repo/api/src/types/result";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import { type Prisma, type TransactionClient, withDb } from "@repo/database";
import { waitUntil } from "@vercel/functions";
import { nextProducesLinkSortOrder } from "@/app/artifact-links/produces-link-sort-order";
import {
  type AuditActor,
  systemAuditActor,
} from "@/app/audit/audit-emit-service";
import { documentMoveService } from "@/app/documents/document-move-service";
import { computeNextSortOrder } from "@/app/documents/document-sort-order";
import { githubIssueCreateIntake } from "@/app/integrations/github/issue-sync/issue-create-intake";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import {
  documentProjection,
  searchIndexService,
} from "@/app/search/search-index-service";
import { documentWhere } from "@/lib/artifact-adapters";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import { dispatchOwnershipNotification } from "@/lib/ownership-notifications";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { generateArtifactSlug } from "@/lib/slug-generator";
import {
  isUserInOrganization,
  USER_NOT_IN_ORGANIZATION_MESSAGE,
} from "@/lib/user-org-membership";
import {
  cleanupFailedInlineImageDocument,
  createDocumentInlineImageErrorCodes,
  toCreatedDocumentInlineImage,
  updateInitialDocumentVersionContent,
} from "./create-document-inline-image-helpers";
import {
  DELETED_DOCUMENT_SELECT,
  documentDeleteService,
} from "./document-delete-service";
import {
  buildCreatedInlineImage,
  createInlineImageAttachmentSafely,
  replaceInlineImagePlaceholders,
  validateInlineImagesBeforeSideEffects,
} from "./document-inline-image-helpers";
import type { DocumentListQueryOptions } from "./document-list-options";
import { findAllDocuments } from "./document-list-read";
import {
  documentIncludeWithContext,
  documentIncludeWithUser,
  splitDocumentPayload,
  toDocument,
  toDocumentWithProject,
} from "./document-utils";
import { notFrozenTemplateWhere } from "./frozen-template";
import type { CreateInlineImageAttachmentError } from "./inline-image-attachment-contract";
import {
  buildSnapshotFromProjectDefaults,
  buildSnapshotFromRepositorySelection,
  inheritSnapshotFromParent,
  parseStoredSnapshot,
} from "./repository-snapshot-helpers";
import { deleteDocumentRoom } from "./room-utils";
import { sanitizeAndLog } from "./sanitize-content";

async function validateUserInOrg(
  userId: string,
  organizationId: string
): Promise<void> {
  const inOrg = await withDb((db) =>
    isUserInOrganization(db, userId, organizationId)
  );
  if (!inOrg) {
    throw new Error(USER_NOT_IN_ORGANIZATION_MESSAGE);
  }
}

export async function createDocumentRecord(
  tx: TransactionClient,
  organizationId: string,
  userId: string,
  rawInput: CreateDocumentInput,
  options: CreateDocumentRecordOptions = {}
): Promise<Document | null> {
  const {
    seedId,
    allowMissingProject = false,
    defaultAssigneeToCreator = true,
    publishToGitHub = true,
  } = options;
  const input: CreateDocumentInput & { type: DocumentType } = {
    ...rawInput,
    type: normalizeDocumentType(rawInput.type),
  };
  if (
    !(
      isProjectOptionalDocumentType(input.type) ||
      input.projectId ||
      allowMissingProject
    )
  ) {
    return null;
  }

  if (input.type === DocumentType.Template) {
    return null;
  }

  const resolvedProjectId = input.projectId;

  const resolvedAssigneeId =
    input.assigneeId ?? (defaultAssigneeToCreator ? userId : null);
  if (resolvedAssigneeId) {
    await validateUserInOrg(resolvedAssigneeId, organizationId);
  }

  if (input.approverId) {
    await validateUserInOrg(input.approverId, organizationId);
  }

  const slug = await generateArtifactSlug(organizationId, input.type);
  const { sourceId, content, repositorySelection, ...documentInput } = input;

  const resolvedSnapshot = await resolveRepositorySnapshot({
    tx,
    organizationId,
    resolvedProjectId,
    repositorySelection,
    sourceId,
  });

  const { artifact: artifactData, detail: detailData } = splitDocumentPayload({
    ...documentInput,
    slug,
    latestVersion: 1,
    projectId: resolvedProjectId,
    assigneeId: resolvedAssigneeId,

    status:
      documentInput.status ?? fallbackStatusForSubtype(documentInput.type),
    repositorySnapshot: resolvedSnapshot,
  });

  const nextSortOrder = resolvedProjectId
    ? await computeNextSortOrder(tx, organizationId, resolvedProjectId)
    : null;

  const createdArtifact = await tx.artifact.create({
    data: {
      ...artifactData,
      ...(nextSortOrder !== null && { sortOrder: nextSortOrder }),
      ...(seedId === undefined ? {} : { id: seedId }),
      organizationId,
      createdById: userId,
      document: { create: detailData },
    } as Prisma.ArtifactUncheckedCreateInput,
    include: documentIncludeWithUser,
  });

  const sanitizedContent = sanitizeAndLog(content ?? null, createdArtifact.id);

  await tx.documentVersion.create({
    data: {
      documentId: createdArtifact.id,
      version: 1,
      content: sanitizedContent,
      createdById: userId,
    },
    select: { id: true },
  });

  if (sourceId) {
    const sortOrder = await nextProducesLinkSortOrder(
      tx,
      organizationId,
      sourceId
    );
    await tx.artifactLink.create({
      data: {
        organizationId,
        sourceId,
        targetId: createdArtifact.id,
        linkType: LinkType.Produces,
        sortOrder,
      },
      select: { id: true },
    });
  }

  if (input.type === DocumentType.Feature && publishToGitHub) {
    await githubIssueCreateIntake.enqueueNewIssue(
      organizationId,
      userId,
      createdArtifact.id,
      resolvedSnapshot
    );
  }

  return toDocument(createdArtifact);
}

async function resolveRepositorySnapshot(opts: {
  tx: TransactionClient;
  organizationId: string;
  resolvedProjectId: string | undefined;
  repositorySelection: RepositorySelectionInput | undefined;
  sourceId: string | undefined;
}): Promise<ArtifactRepositorySnapshot> {
  const {
    tx,
    organizationId,
    resolvedProjectId,
    repositorySelection,
    sourceId,
  } = opts;

  if (repositorySelection) {
    return buildSnapshotFromRepositorySelection(repositorySelection);
  }

  if (sourceId) {
    const sourceDetail = await tx.documentDetail.findFirst({
      where: { artifactId: sourceId, artifact: { organizationId } },
      select: { repositorySnapshot: true },
    });
    const parsed = parseStoredSnapshot(sourceDetail?.repositorySnapshot);
    if (parsed && parsed.repositories.length > 0) {
      return inheritSnapshotFromParent(parsed);
    }
  }

  if (!resolvedProjectId) {
    return {
      repositories: [],
      source: SnapshotSource.None,
      createdAt: new Date().toISOString(),
    };
  }

  const project = await tx.project.findFirst({
    where: { id: resolvedProjectId, organizationId },
    select: { settings: true },
  });
  if (!project) {
    return {
      repositories: [],
      source: SnapshotSource.None,
      createdAt: new Date().toISOString(),
    };
  }

  return buildSnapshotFromProjectDefaults(
    resolvedProjectId,
    organizationId,
    (project.settings ?? {}) as JsonObject
  );
}

export const documentService = {
  async findAll(
    options: DocumentListQueryOptions,
    now: Date = new Date()
  ): Promise<DocumentWithProject[]> {
    return await findAllDocuments(options, now);
  },

  async findById(
    id: string,
    organizationId: string
  ): Promise<DocumentWithProject | null> {
    const artifact = await withDb((db) =>
      db.artifact.findUnique({
        where: {
          id,
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        include: documentIncludeWithContext,
      })
    );

    if (artifact?.type !== ArtifactType.Document) {
      return null;
    }

    return toDocumentWithProject(artifact);
  },

  async findBySlug(
    slug: string,
    organizationId: string
  ): Promise<DocumentWithProject | null> {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: {
          organizationId,
          slug: { in: expandSlugAliases(slug) },
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        include: documentIncludeWithContext,
      })
    );

    if (artifact?.type !== ArtifactType.Document) {
      return null;
    }

    return toDocumentWithProject(artifact);
  },

  async findCanonicalSlugAndId(
    slug: string,
    organizationId: string
  ): Promise<{ id: string; slug: string } | null> {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: {
          organizationId,
          slug: { in: expandSlugAliases(slug) },
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        select: { id: true, slug: true, type: true },
      })
    );
    return artifact?.type === ArtifactType.Document && artifact.slug !== null
      ? { id: artifact.id, slug: artifact.slug }
      : null;
  },

  async findByIdSimple(
    id: string,
    organizationId: string
  ): Promise<Document | null> {
    const artifact = await withDb((db) =>
      db.artifact.findUnique({
        where: {
          id,
          organizationId,
          AND: [sourceVisibleArtifactWhere(organizationId)],
        },
        include: documentIncludeWithUser,
      })
    );
    if (artifact?.type !== ArtifactType.Document) {
      return null;
    }
    return toDocument(artifact);
  },

  /**
   * Whether `id` names a DOCUMENT in `organizationId`, for route gates that
   * consume nothing else (ISS-14848). No include graph.
   */
  async existsById(id: string, organizationId: string): Promise<boolean> {
    const artifact = await withDb((db) =>
      db.artifact.findUnique({
        where: documentWhere({ id, organizationId }),
        select: { id: true },
      })
    );
    return artifact !== null;
  },

  async findSlugById(
    id: string,
    organizationId: string
  ): Promise<string | null> {
    const artifact = await withDb((db) =>
      db.artifact.findUnique({
        where: documentWhere({ id, organizationId }),
        select: { slug: true },
      })
    );
    return artifact?.slug ?? null;
  },

  async create(
    organizationId: string,
    userId: string,
    input: CreateDocumentInput,

    recordCreated?: RecordCreatedArtifact,

    seedId?: string,
    actorKind: NotificationActorKind = NotificationActorKind.User
  ): Promise<Document | null> {
    return await createDocumentWithReceipt(
      organizationId,
      userId,
      input,
      recordCreated,
      seedId,
      actorKind
    );
  },

  async createWithInlineImages(
    organizationId: string,
    userId: string,
    input: CreateDocumentInput,
    inlineImages: CreateDocumentInlineImageInput[],

    recordCreated?: RecordCreatedArtifact,
    actorKind: NotificationActorKind = NotificationActorKind.User
  ): Promise<CreateDocumentWithInlineImagesResult> {
    const placeholderValidation = validateInlineImagesBeforeSideEffects(
      input.content,
      inlineImages,
      createDocumentInlineImageErrorCodes,
      MAX_CREATE_DOCUMENT_INLINE_EXPANDED_CONTENT_CHARS
    );
    if (!placeholderValidation.ok) {
      return Result.err(placeholderValidation.error);
    }

    const createdDocument = await documentService.create(
      organizationId,
      userId,
      input,
      recordCreated,
      undefined,
      actorKind
    );
    if (!createdDocument) {
      return Result.err({
        code: CreateDocumentErrorCode.DocumentCreateFailed,
      });
    }

    const createdImages: CreatedDocumentVersionInlineImage[] = [];
    for (const inlineImage of inlineImages) {
      const imageResult = await createInlineImageAttachmentSafely({
        documentId: createdDocument.id,
        failureReason: CreateDocumentErrorCode.InlineImageCreationFailed,
        inlineImage,
        logScope: "[document-service]",
        organizationId,
        userId,
      });
      if (!imageResult.ok) {
        const cleanup = await cleanupFailedInlineImageDocument({
          createdDocument,
          createdImages,
          deleteDocument: deleteCreatedInlineImageDocument,
          organizationId,
          reason: CreateDocumentErrorCode.InlineImageCreationFailed,
          userId,
        });
        return Result.err({
          cleanupFailed: cleanup.failed,
          cleanupFailedCount: cleanup.failedAttachmentCount,
          code: CreateDocumentErrorCode.InlineImageCreationFailed,
          documentCleanupFailed: cleanup.documentFailed,
          documentCleanupSkipped: cleanup.documentSkipped,
          inlineImageError: imageResult.error,
          placeholder: inlineImage.placeholder,
        });
      }

      createdImages.push(
        buildCreatedInlineImage(imageResult.value, inlineImage)
      );
    }

    const versionContent = replaceInlineImagePlaceholders(
      input.content,
      createdImages
    );
    const persistedVersionContent = await updateInitialDocumentVersionContent(
      createdDocument.id,
      organizationId,
      versionContent
    );
    if (persistedVersionContent === null) {
      const cleanup = await cleanupFailedInlineImageDocument({
        createdDocument,
        createdImages,
        deleteDocument: deleteCreatedInlineImageDocument,
        organizationId,
        reason: CreateDocumentErrorCode.VersionContentUpdateFailed,
        userId,
      });
      return Result.err({
        cleanupFailed: cleanup.failed,
        cleanupFailedCount: cleanup.failedAttachmentCount,
        code: CreateDocumentErrorCode.VersionContentUpdateFailed,
        documentCleanupFailed: cleanup.documentFailed,
        documentCleanupSkipped: cleanup.documentSkipped,
      });
    }

    indexDocumentProjection(createdDocument, persistedVersionContent);

    return Result.ok({
      document: createdDocument,
      inlineImages: createdImages.map(toCreatedDocumentInlineImage),
      versionContent: persistedVersionContent,
    });
  },

  async update(
    id: string,
    organizationId: string,
    input: Omit<UpdateDocumentInput, "id">
  ): Promise<Document> {
    if (input.assigneeId) {
      await validateUserInOrg(input.assigneeId, organizationId);
    }
    if (input.approverId) {
      await validateUserInOrg(input.approverId, organizationId);
    }
    const { projectId } = input;
    if (projectId) {
      const project = await withDb((db) =>
        db.project.findUnique({
          where: { id: projectId, organizationId },
          select: { id: true },
        })
      );
      if (!project) {
        throw new Error(
          "Invalid project ID: project not found in this organization"
        );
      }
    }

    if (input.status !== undefined) {
      const existing = await withDb((db) =>
        db.artifact.findUnique({
          where: { id, organizationId },
          select: { subtype: true },
        })
      );
      if (!existing) {
        throw new Error("Document not found in this organization");
      }
      if (!statusOptionsForSubtype(existing.subtype).includes(input.status)) {
        throw new Error(
          `Status "${input.status}" is not valid for this ${existing.subtype ?? "document"}`
        );
      }
    }

    const { artifact: artifactData, detail: detailData } =
      splitDocumentPayload(input);
    const updated = await withDb((db) =>
      db.artifact.update({
        where: { id, organizationId },
        data: {
          ...artifactData,
          ...(Object.keys(detailData).length > 0 && {
            document: { update: detailData },
          }),
        },
        include: documentIncludeWithUser,
      })
    );
    const document = toDocument(updated);

    indexDocumentProjection(document, undefined);
    return document;
  },

  delete: documentDeleteService.delete,

  reorder: documentMoveService.reorder,

  moveArtifact: documentMoveService.moveArtifact,

  batchFetchDocumentMeta(
    organizationId: string,
    slugs: string[]
  ): Promise<DocumentMetaMap> {
    if (slugs.length === 0) {
      return Promise.resolve({});
    }
    return withDb(async (db) => {
      if (slugs.length > BATCH_META_MAX_SLUGS) {
        throw new Error(
          `batchFetchDocumentMeta: too many slugs (max ${BATCH_META_MAX_SLUGS})`
        );
      }
      const artifacts = await db.artifact.findMany({
        where: documentWhere({ organizationId, slug: { in: slugs } }),
        select: { slug: true, name: true, subtype: true },
      });

      const validDocumentTypes = new Set<string>(Object.values(DocumentType));
      return Object.fromEntries(
        artifacts
          .filter((a): a is typeof a & { slug: string } => a.slug !== null)
          .map((a): [string, DocumentMeta] => {
            const type =
              a.subtype !== null && validDocumentTypes.has(a.subtype)
                ? (a.subtype as DocumentType)
                : undefined;
            return [
              a.slug,
              { title: a.name, ...(type !== undefined && { type }) },
            ];
          })
      );
    });
  },

  async batchDelete(
    documentIds: string[],
    organizationId: string,
    actor: AuditActor,
    transactionId: string,
    recordDeleted?: RecordWriteInTransaction<{ deletedIds: string[] }>
  ): Promise<{ deletedIds: string[]; failedIds: string[] }> {
    const uniqueIds = [...new Set(documentIds)];

    const foundArtifacts = await withDb.tx(async (tx) => {
      const artifacts = await tx.artifact.findMany({
        where: {
          ...documentWhere({ id: { in: uniqueIds }, organizationId }),
          ...notFrozenTemplateWhere(),
        },
        select: { id: true, ...DELETED_DOCUMENT_SELECT },
      });

      const foundIds = artifacts.map((a: { id: string }) => a.id);

      await tx.artifact.deleteMany({
        where: { id: { in: foundIds }, organizationId },
      });

      await documentDeleteService.enqueueBatchAuditEvents(
        organizationId,
        actor,
        artifacts,
        transactionId
      );
      await recordDeleted?.(tx, { deletedIds: foundIds });

      return artifacts;
    });

    const foundIds = foundArtifacts.map((a) => a.id);
    const foundIdSet = new Set(foundIds);
    const missingIds = uniqueIds.filter((id) => !foundIdSet.has(id));

    for (const { slug } of foundArtifacts) {
      if (slug !== null) {
        deleteDocumentRoom(organizationId, slug);
      }
    }

    return { deletedIds: foundIds, failedIds: missingIds };
  },
};

export type CreateDocumentError = {
  code: CreateDocumentErrorCodeType;
  placeholder?: string;
  inlineImageError?: CreateInlineImageAttachmentError;
  cleanupFailed?: boolean;
  cleanupFailedCount?: number;
  documentCleanupFailed?: boolean;
  documentCleanupSkipped?: boolean;
  estimatedContentChars?: number;
  maxContentChars?: number;
  requestBodyBytes?: number;
  maxBytes?: number;
};

export type CreateDocumentWithInlineImagesSuccess = {
  document: Document;
  versionContent: string;
  inlineImages: CreatedDocumentInlineImage[];
};

type CreateDocumentWithInlineImagesResult = ServiceResult<
  CreateDocumentWithInlineImagesSuccess,
  CreateDocumentError
>;

async function deleteCreatedInlineImageDocument(
  documentId: string,
  organizationId: string
): Promise<boolean> {
  try {
    await documentService.delete(
      documentId,
      organizationId,
      systemAuditActor()
    );
    return true;
  } catch {
    return false;
  }
}

export function indexDocumentProjection(
  document: Document,
  body: string | null | undefined
): void {
  const project = (resolvedBody: string | null) =>
    documentProjection({
      id: document.id,
      organizationId: document.organizationId,
      title: document.title,
      slug: document.slug,
      entitySubtype: document.type,
      body: resolvedBody,
      projectId: document.projectId,
      assigneeId: document.assigneeId,
      status: document.status,
      priority: document.priority,
      updatedAt: document.updatedAt,
    });

  if (body !== undefined) {
    searchIndexService.indexAfterCommit(project(body));
    return;
  }

  waitUntil(
    latestDocumentVersionContent(document.id, document.organizationId)
      .catch(() => null)
      .then((resolvedBody) => {
        searchIndexService.indexAfterCommit(project(resolvedBody));
      })
  );
}

function latestDocumentVersionContent(
  documentId: string,
  organizationId: string
): Promise<string | null> {
  return withDb(async (db) => {
    const latest = await db.documentVersion.findFirst({
      where: {
        documentId,
        documentDetail: { artifact: { organizationId } },
      },
      orderBy: { version: "desc" },
      select: { content: true },
    });
    return latest?.content ?? null;
  });
}

async function createDocumentWithReceipt(
  organizationId: string,
  userId: string,
  input: CreateDocumentInput,
  recordCreated?: RecordCreatedArtifact,
  seedId?: string,
  actorKind: NotificationActorKind = NotificationActorKind.User
): Promise<Document | null> {
  const createdDocument = await withDb.tx(async (tx) => {
    const created = await createDocumentRecord(
      tx,
      organizationId,
      userId,
      input,
      { seedId }
    );
    if (created) {
      await recordCreated?.(tx, created);
    }
    return created;
  });

  if (createdDocument) {
    publishCreatedDocument(createdDocument, input.content ?? null, actorKind);
  }

  return createdDocument;
}

export type RecordCreatedArtifact = (
  tx: TransactionClient,
  created: Document
) => Promise<void>;

export function publishCreatedDocument(
  document: Document,
  content: string | null,
  actorKind: NotificationActorKind = NotificationActorKind.User
): void {
  dispatchOwnershipNotification({
    organizationId: document.organizationId,
    artifactId: document.id,
    previousAssigneeId: null,
    assigneeId: document.assigneeId,
    actorId: document.createdById,
    actorKind,
    isCreate: true,
  });
  if (document.type === DocumentType.Feature) {
    scheduleGitHubIssueSync(document.organizationId);
  }
  indexDocumentProjection(document, content);
}

export type CreateDocumentRecordOptions = {
  seedId?: string;
  allowMissingProject?: boolean;
  defaultAssigneeToCreator?: boolean;
  publishToGitHub?: boolean;
};
