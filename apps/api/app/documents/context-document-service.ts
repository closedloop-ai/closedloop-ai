import { LinkType } from "@repo/api/src/types/artifact";
import {
  type CreateDocumentInput,
  type Document,
  DocumentStatus,
  DocumentType,
} from "@repo/api/src/types/document";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { artifactLinksService } from "@/app/artifact-links/service";
import { systemAuditActor } from "@/app/audit/audit-emit-service";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import {
  createDocumentRecord,
  documentService,
  publishCreatedDocument,
} from "./document-service";

export const ContextDocumentErrorCode = {
  CreateFailed: "create_failed",
  LinkRejected: "link_rejected",
} as const;
export type ContextDocumentErrorCode =
  (typeof ContextDocumentErrorCode)[keyof typeof ContextDocumentErrorCode];

export type ContextDocumentError = {
  code: ContextDocumentErrorCode;
  cause?: unknown;
};

export type ContextDocumentWrite = {
  documentId: string;
  linkId: string;
};

export const contextDocumentService = {
  createWithContent(
    params: ContextDocumentContentParams,
    recordWrite?: RecordWriteInTransaction<ContextDocumentWrite>
  ): Promise<Result<{ artifactId: string }, ContextDocumentError>> {
    return writeInShape(recordWrite, {
      unrecorded: () => createWithContentUnrecorded(params),
      recorded: (record) => createWithContentRecorded(params, record),
    });
  },
};

type ContextDocumentContentParams = ContextDocumentParams & {
  title: string;
  content: string;
  fileName: string;
};

async function createWithContentRecorded(
  params: ContextDocumentContentParams,
  recordWrite: RecordWriteInTransaction<ContextDocumentWrite>
): Promise<Result<{ artifactId: string }, ContextDocumentError>> {
  const written = await writeContextDocument(
    params,
    {
      title: params.title,
      content: params.content,
      fileName: params.fileName,
    },
    recordWrite
  );
  if (!written.ok) {
    return written;
  }
  return Result.ok({ artifactId: written.value.documentId });
}

type ContextDocumentParams = {
  organizationId: string;
  userId: string;
  sourceDocumentId: string;
  projectId: string;
};

class ContextDocumentRollback extends Error {
  readonly failure: ContextDocumentError;
  constructor(failure: ContextDocumentError) {
    super(failure.code);
    this.failure = failure;
  }
}

async function writeContextDocument(
  params: ContextDocumentParams,
  fields: Pick<CreateDocumentInput, "title" | "content" | "fileName">,
  recordWrite: RecordWriteInTransaction<ContextDocumentWrite>
): Promise<Result<ContextDocumentWrite, ContextDocumentError>> {
  let committed: { document: Document; write: ContextDocumentWrite };
  try {
    committed = await withDb.tx(async (tx) => {
      const document = await createDocumentRecord(
        tx,
        params.organizationId,
        params.userId,
        {
          ...fields,
          type: DocumentType.Prd,
          status: DocumentStatus.Draft,
          projectId: params.projectId,
        }
      );
      if (!document) {
        throw new ContextDocumentRollback({
          code: ContextDocumentErrorCode.CreateFailed,
        });
      }
      const link = await artifactLinksService.createLink(
        params.organizationId,
        {
          sourceId: document.id,
          targetId: params.sourceDocumentId,
          linkType: LinkType.Produces,
        }
      );
      if (!link.ok) {
        throw new ContextDocumentRollback({
          code: ContextDocumentErrorCode.LinkRejected,
          cause: link.error,
        });
      }
      const write: ContextDocumentWrite = {
        documentId: document.id,
        linkId: link.value.id,
      };
      await recordWrite(tx, write);
      return { document, write };
    });
  } catch (error) {
    if (error instanceof ContextDocumentRollback) {
      return Result.err(error.failure);
    }
    throw error;
  }
  publishCreatedDocument(committed.document, fields.content ?? null);
  return Result.ok(committed.write);
}

async function createWithContentUnrecorded(
  params: ContextDocumentContentParams
): Promise<Result<{ artifactId: string }, ContextDocumentError>> {
  const artifact = await documentService.create(
    params.organizationId,
    params.userId,
    {
      type: DocumentType.Prd,
      status: DocumentStatus.Draft,
      projectId: params.projectId,
      title: params.title,
      content: params.content,
      fileName: params.fileName,
    }
  );
  if (!artifact) {
    return Result.err({ code: ContextDocumentErrorCode.CreateFailed });
  }

  let link: Awaited<ReturnType<typeof linkContextDocument>>;
  try {
    link = await linkContextDocument(params, artifact.id);
  } catch (error) {
    await deleteContextDocument(artifact.id, params.organizationId);
    throw error;
  }
  if (!link.ok) {
    await deleteContextDocument(artifact.id, params.organizationId);
    return Result.err({
      code: ContextDocumentErrorCode.LinkRejected,
      cause: link.error,
    });
  }
  return Result.ok({ artifactId: artifact.id });
}

function linkContextDocument(
  params: ContextDocumentParams,
  artifactId: string
) {
  return artifactLinksService.createLink(params.organizationId, {
    sourceId: artifactId,
    targetId: params.sourceDocumentId,
    linkType: LinkType.Produces,
  });
}

async function deleteContextDocument(
  artifactId: string,
  organizationId: string
): Promise<void> {
  await documentService.delete(artifactId, organizationId, systemAuditActor());
}
