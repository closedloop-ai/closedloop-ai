import {
  type ArtifactPriorityMutationError,
  stalePriorityConflict,
} from "@repo/api/src/types/artifact-priority-mutation";
import type { Priority } from "@repo/api/src/types/common";
import {
  type ArtifactStatus,
  type Document,
  IssueStatus,
  statusOptionsForSubtype,
  type UpdateDocumentInput,
} from "@repo/api/src/types/document";
import {
  type DocumentFieldMutationError,
  staleDocumentAssigneeConflict,
  staleDocumentTitleConflict,
} from "@repo/api/src/types/document-field-mutation";
import {
  type BatchUpdateDocumentStatusResult,
  type DocumentStatusMutationError,
  DocumentStatusMutationErrorCode,
  type DocumentStatusMutationInvalidStatus,
  type DocumentStatusMutationStaleStatus,
  STALE_STATUS_CONFLICT_MESSAGE,
} from "@repo/api/src/types/document-status-mutation";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { type TransactionClient, withDb } from "@repo/database";
import { z } from "zod";
import { githubIssueStatusMappingService } from "@/app/integrations/github/issue-sync/status-mapping-service";
import { documentWhere } from "@/lib/artifact-adapters";
import { getPrismaErrorCode } from "@/lib/db-utils";
import { isUserInOrganization } from "@/lib/user-org-membership";
import { type LockedDocumentRow, lockDocumentRows } from "./document-row-lock";
import { writeStatusChanges } from "./document-status-batch-write";
import {
  documentIncludeWithUser,
  splitDocumentPayload,
  toDocument,
} from "./document-utils";
import { isFrozenTemplateType } from "./frozen-template";

type StatusMutationServiceResult<T> = Result<T, DocumentStatusMutationError>;

type SingleUpdateServiceResult<T> = Result<
  T,
  | DocumentStatusMutationError
  | ArtifactPriorityMutationError
  | DocumentFieldMutationError
>;

type DocumentStatusUpdateResult = {
  document: Document;
  previous: Document;
};

type SingleDocumentWrite = DocumentStatusUpdateResult & { written: boolean };

export const documentStatusMutationService = {
  updateDocument(
    id: string,
    organizationId: string,
    input: Omit<UpdateDocumentInput, "id">,
    actorId?: string
  ): Promise<SingleUpdateServiceResult<SingleDocumentWrite>> {
    return updateSingleDocument(id, organizationId, input, actorId).catch(
      (error: unknown) =>
        classifySingleUpdateError(error, id, organizationId, input)
    );
  },

  batchUpdateStatus(
    documentIds: string[],
    status: ArtifactStatus,
    organizationId: string,
    expectedStatusById?: Record<string, string>,
    actorId?: string
  ): Promise<StatusMutationServiceResult<BatchUpdateDocumentStatusResult>> {
    const uniqueIds = [...new Set(documentIds)];

    return withDb.tx(
      async (
        tx
      ): Promise<
        StatusMutationServiceResult<BatchUpdateDocumentStatusResult>
      > => {
        const lockedRows = await lockDocumentRows(
          tx,
          uniqueIds,
          organizationId
        );
        const foundIds = new Set(lockedRows.map((row) => row.id));
        const missingIds = uniqueIds.filter((id) => !foundIds.has(id));
        if (missingIds.length > 0) {
          return missingDocumentsResult(missingIds, Status.BadRequest);
        }

        const invalidStatuses = collectInvalidStatuses(lockedRows, status);
        if (invalidStatuses.length > 0) {
          return invalidStatusesResult(status, invalidStatuses);
        }

        const staleStatuses = collectStaleStatuses(
          lockedRows,
          expectedStatusById,
          status
        );
        if (staleStatuses.length > 0) {
          return staleStatusesResult(staleStatuses);
        }

        const rowsById = new Map(lockedRows.map((row) => [row.id, row]));
        const requestedRows = uniqueIds.flatMap((id): LockedDocumentRow[] => {
          const row = rowsById.get(id);
          return row ? [row] : [];
        });
        if (actorId) {
          const native = z.enum(IssueStatus).safeParse(status);
          if (native.success) {
            const mapped =
              await githubIssueStatusMappingService.enqueueNativeBatch(
                organizationId,
                requestedRows
                  .filter((row) => row.status !== status)
                  .map((row) => row.id),
                actorId,
                native.data
              );
            if (!mapped.ok) {
              return Result.err({
                status: mapped.error,
                code: DocumentStatusMutationErrorCode.GitHubStatusMappingUnavailable,
                message: "GitHub status mapping unavailable",
              });
            }
          }
        }
        const { transitions, changedIds } = await writeStatusChanges(
          tx,
          requestedRows,
          status,
          organizationId
        );

        return Result.ok({ updatedIds: uniqueIds, changedIds, transitions });
      }
    );
  },
};

function updateSingleDocument(
  id: string,
  organizationId: string,
  input: Omit<UpdateDocumentInput, "id">,
  actorId?: string
): Promise<SingleUpdateServiceResult<SingleDocumentWrite>> {
  if (!(hasGuard(input) || requestsAuditedTransition(input))) {
    return prepareAndWriteSingleDocument(id, organizationId, input, actorId);
  }
  return withDb.tx(async (tx) => {
    await lockDocumentRows(tx, [id], organizationId);
    return prepareAndWriteSingleDocument(id, organizationId, input, actorId);
  });
}

async function prepareAndWriteSingleDocument(
  id: string,
  organizationId: string,
  input: Omit<UpdateDocumentInput, "id">,
  actorId?: string
): Promise<SingleUpdateServiceResult<SingleDocumentWrite>> {
  const preparation: SingleUpdateServiceResult<{ previous: Document }> =
    await withDb(async (db) => {
      const previousArtifact = await db.artifact.findUnique({
        where: documentWhere({ id, organizationId }),
        include: documentIncludeWithUser,
      });
      if (!previousArtifact || isFrozenTemplateType(previousArtifact.subtype)) {
        return missingDocumentsResult<{ previous: Document }>([id]);
      }

      const previous = toDocument(previousArtifact);
      const validation = await validateSingleUpdate(db, previous, input);
      if (!validation.ok) {
        return validation;
      }

      return Result.ok({ previous });
    });
  if (!preparation.ok) {
    return preparation;
  }

  const {
    expectedStatus: _expectedStatus,
    expectedPriority: _expectedPriority,
    expectedTitle: _expectedTitle,
    expectedAssigneeId: _expectedAssigneeId,
    ...writeInput
  } = input;
  const { previous } = preparation.value;
  if (isGuardedRetry(input, writeInput, previous)) {
    return Result.ok({ document: previous, previous, written: false });
  }
  if (
    actorId &&
    input.status !== undefined &&
    input.status !== previous.status
  ) {
    const native = z.enum(IssueStatus).safeParse(input.status);
    if (native.success) {
      const mapped = await githubIssueStatusMappingService.enqueueNative(
        organizationId,
        id,
        actorId,
        native.data
      );
      if (!mapped.ok) {
        return Result.err({
          status: mapped.error,
          code: DocumentStatusMutationErrorCode.GitHubStatusMappingUnavailable,
          message: "GitHub status mapping unavailable",
        });
      }
    }
  }
  const { artifact: artifactData, detail: detailData } =
    splitDocumentPayload(writeInput);
  const updated = await withDb((db) =>
    db.artifact.update({
      where: singleUpdateWhere(id, organizationId, input),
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

  return Result.ok({ document, previous, written: true });
}

async function classifySingleUpdateError(
  error: unknown,
  id: string,
  organizationId: string,
  input: Omit<UpdateDocumentInput, "id">
): Promise<SingleUpdateServiceResult<SingleDocumentWrite>> {
  if (getPrismaErrorCode(error) !== "P2025") {
    throw error;
  }

  const current = await withDb((db) =>
    db.artifact.findUnique({
      where: documentWhere({ id, organizationId }),
      select: {
        id: true,
        status: true,
        priority: true,
        name: true,
        assigneeId: true,
      },
    })
  );
  if (!current) {
    return missingDocumentsResult([id]);
  }
  const stale = firstStaleGuard({ ...current, title: current.name }, input);
  if (stale) {
    return Result.err(stale);
  }

  throw error;
}

function singleUpdateWhere(
  id: string,
  organizationId: string,
  input: Omit<UpdateDocumentInput, "id">
) {
  return documentWhere({
    id,
    organizationId,
    ...(input.expectedStatus === undefined
      ? {}
      : statusGuard(input.expectedStatus, input.status)),
    ...(input.expectedPriority === undefined
      ? {}
      : priorityGuard(input.expectedPriority, input.priority)),
    ...(input.expectedTitle === undefined
      ? {}
      : titleGuard(input.expectedTitle, input.title)),
    ...(input.expectedAssigneeId === undefined
      ? {}
      : assigneeGuard(input.expectedAssigneeId, input.assigneeId)),
  });
}

async function validateSingleUpdate(
  tx: TransactionClient,
  previous: Document,
  input: Omit<UpdateDocumentInput, "id">
): Promise<SingleUpdateServiceResult<true>> {
  const stale = firstStaleGuard(previous, input);
  if (stale) {
    return Result.err(stale);
  }

  if (
    input.status !== undefined &&
    !statusOptionsForSubtype(previous.type).includes(input.status)
  ) {
    return invalidStatusesResult(input.status, [
      {
        documentId: previous.id,
        currentStatus: previous.status,
        targetStatus: input.status,
        subtype: previous.type,
        allowedStatuses: [...statusOptionsForSubtype(previous.type)],
      },
    ]);
  }

  const references = await validateUpdateReferences(
    tx,
    previous.organizationId,
    input
  );
  if (!references.ok) {
    return references;
  }

  return Result.ok(true);
}

async function validateUpdateReferences(
  tx: TransactionClient,
  organizationId: string,
  input: Omit<UpdateDocumentInput, "id">
): Promise<StatusMutationServiceResult<true>> {
  if (
    input.assigneeId &&
    !(await isUserInOrganization(tx, input.assigneeId, organizationId))
  ) {
    return invalidReferenceResult("assigneeId", input.assigneeId);
  }

  if (
    input.approverId &&
    !(await isUserInOrganization(tx, input.approverId, organizationId))
  ) {
    return invalidReferenceResult("approverId", input.approverId);
  }

  if (input.projectId) {
    const project = await tx.project.findUnique({
      where: { id: input.projectId, organizationId },
      select: { id: true },
    });
    if (!project) {
      return invalidReferenceResult("projectId", input.projectId);
    }
  }

  return Result.ok(true);
}

export function collectInvalidStatuses(
  rows: LockedDocumentRow[],
  status: ArtifactStatus
): DocumentStatusMutationInvalidStatus[] {
  return rows
    .filter((row) => !statusOptionsForSubtype(row.subtype).includes(status))
    .map((row) => ({
      documentId: row.id,
      currentStatus: row.status,
      targetStatus: status,
      subtype: row.subtype,
      allowedStatuses: [...statusOptionsForSubtype(row.subtype)],
    }));
}

export function collectStaleStatuses(
  rows: LockedDocumentRow[],
  expectedStatusById: Record<string, string> | undefined,
  status: string
): DocumentStatusMutationStaleStatus[] {
  if (!expectedStatusById) {
    return [];
  }

  return rows.flatMap((row): DocumentStatusMutationStaleStatus[] => {
    const expectedStatus = expectedStatusById[row.id];
    return expectedStatus !== undefined &&
      isStaleExpectation(row.status, status, expectedStatus)
      ? [{ documentId: row.id, currentStatus: row.status, expectedStatus }]
      : [];
  });
}

function missingDocumentsResult<T>(
  documentIds: string[],
  status: StatusCode = Status.NotFound
): StatusMutationServiceResult<T> {
  return Result.err({
    status,
    code: DocumentStatusMutationErrorCode.ArtifactsNotFound,
    message: "One or more documents were not found",
    details: {
      missingDocuments: documentIds.map((documentId) => ({ documentId })),
    },
  });
}

function invalidStatusesResult<T>(
  status: ArtifactStatus,
  invalidStatuses: DocumentStatusMutationInvalidStatus[]
): StatusMutationServiceResult<T> {
  return Result.err({
    status: Status.BadRequest,
    code: DocumentStatusMutationErrorCode.InvalidStatusForSubtype,
    message: `Status "${status}" is not valid for one or more selected documents`,
    details: { invalidStatuses },
  });
}

function staleStatusesResult<T>(
  staleStatuses: DocumentStatusMutationStaleStatus[]
): StatusMutationServiceResult<T> {
  return Result.err(staleStatusesError(staleStatuses));
}

function staleStatusesError(
  staleStatuses: DocumentStatusMutationStaleStatus[]
): DocumentStatusMutationError {
  return {
    status: Status.Conflict,
    code: DocumentStatusMutationErrorCode.StaleStatus,
    message: STALE_STATUS_CONFLICT_MESSAGE,
    details: { staleStatuses },
  };
}

function invalidReferenceResult<T>(
  field: string,
  id: string
): StatusMutationServiceResult<T> {
  return Result.err({
    status: Status.BadRequest,
    code: DocumentStatusMutationErrorCode.InvalidReference,
    message: `${field} is not valid for this organization`,
    details: { field, id },
  });
}

function statusGuard(
  expected: string,
  requested: string | undefined
): { status: string | { in: string[] } } {
  return requested === undefined || requested === expected
    ? { status: expected }
    : { status: { in: [expected, requested] } };
}

function priorityGuard(
  expected: Priority | null,
  requested: Priority | null | undefined
): { priority: Priority | null } | { OR: { priority: Priority | null }[] } {
  return requested === undefined || requested === expected
    ? { priority: expected }
    : { OR: [{ priority: expected }, { priority: requested }] };
}

function isGuardedRetry(
  input: Omit<UpdateDocumentInput, "id">,
  writeInput: Omit<
    UpdateDocumentInput,
    | "id"
    | "expectedStatus"
    | "expectedPriority"
    | "expectedTitle"
    | "expectedAssigneeId"
  >,
  previous: Document
): boolean {
  if (!hasGuard(input)) {
    return false;
  }
  const fields = Object.entries(writeInput).filter(
    ([, value]) => value !== undefined
  );
  return (
    fields.length > 0 &&
    fields.every(
      ([key, value]) =>
        (key === "status" && value === previous.status) ||
        (key === "priority" && value === previous.priority) ||
        (key === "title" && value === previous.title) ||
        (key === "assigneeId" && value === previous.assigneeId)
    )
  );
}

function hasGuard(input: Omit<UpdateDocumentInput, "id">): boolean {
  return (
    input.expectedStatus !== undefined ||
    input.expectedPriority !== undefined ||
    input.expectedTitle !== undefined ||
    input.expectedAssigneeId !== undefined
  );
}

function requestsAuditedTransition(
  input: Omit<UpdateDocumentInput, "id">
): boolean {
  return (
    input.status !== undefined ||
    input.priority !== undefined ||
    input.projectId !== undefined
  );
}

type GuardedFields = Pick<
  Document,
  "id" | "priority" | "title" | "assigneeId"
> & {
  status: string;
};

function firstStaleGuard(
  current: GuardedFields,
  input: Omit<UpdateDocumentInput, "id">
):
  | DocumentStatusMutationError
  | ArtifactPriorityMutationError
  | DocumentFieldMutationError
  | null {
  const documentId = current.id;
  const { expectedStatus, expectedPriority, expectedTitle } = input;
  if (
    expectedStatus !== undefined &&
    isStaleExpectation<string>(current.status, input.status, expectedStatus)
  ) {
    return staleStatusesError([
      { documentId, currentStatus: current.status, expectedStatus },
    ]);
  }
  if (
    expectedPriority !== undefined &&
    isStaleExpectation(current.priority, input.priority, expectedPriority)
  ) {
    return stalePriorityConflict([
      { documentId, currentPriority: current.priority, expectedPriority },
    ]);
  }
  if (
    expectedTitle !== undefined &&
    isStaleExpectation(current.title, input.title, expectedTitle)
  ) {
    return staleDocumentTitleConflict({
      documentId,
      currentTitle: current.title,
      expectedTitle,
    });
  }
  const { expectedAssigneeId } = input;
  if (
    expectedAssigneeId !== undefined &&
    isStaleExpectation(current.assigneeId, input.assigneeId, expectedAssigneeId)
  ) {
    return staleDocumentAssigneeConflict({
      documentId,
      currentAssigneeId: current.assigneeId,
      expectedAssigneeId,
    });
  }
  return null;
}

function titleGuard(
  expected: string,
  requested: string | undefined
): { name: string | { in: string[] } } {
  return requested === undefined || requested === expected
    ? { name: expected }
    : { name: { in: [expected, requested] } };
}

function assigneeGuard(
  expected: string | null,
  requested: string | null | undefined
):
  | { assigneeId: string | null }
  | { AND: [{ OR: { assigneeId: string | null }[] }] } {
  return requested === undefined || requested === expected
    ? { assigneeId: expected }
    : {
        AND: [{ OR: [{ assigneeId: expected }, { assigneeId: requested }] }],
      };
}

export async function validateUndoTransactionReference(
  organizationId: string,
  undoOfTransactionId: string | undefined
): Promise<StatusMutationServiceResult<true>> {
  if (undoOfTransactionId === undefined) {
    return Result.ok(true);
  }
  const forward = await withDb((db) =>
    db.artifactActivityEvent.findFirst({
      where: { organizationId, transactionId: undoOfTransactionId },
      select: { id: true },
    })
  );
  if (!forward) {
    return invalidReferenceResult("undoOfTransactionId", undoOfTransactionId);
  }
  return Result.ok(true);
}
