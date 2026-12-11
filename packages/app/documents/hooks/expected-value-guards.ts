import type { ExpectedPriorityById } from "@repo/api/src/types/artifact-priority-mutation";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import {
  type ArtifactStatus,
  DOCUMENT_STATUS_OPTIONS,
  ISSUE_STATUS_OPTIONS,
  type UpdateDocumentInput,
} from "@repo/api/src/types/document";
import type { ArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import { isPriority } from "@repo/api/src/types/priority-contract";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { isRecord } from "@repo/lib/harness/type-guards";
import type { QueryClient } from "@tanstack/react-query";

export type BatchUpdateStatusInput = {
  documentIds: string[];
  status: ArtifactStatus;
  expectedStatusById?: Record<string, string>;
  surface?: ArtifactStatusEditSurface;
};

export type BatchUpdatePriorityInput = {
  documentIds: string[];
  priority: Priority | null;
  expectedPriorityById?: ExpectedPriorityById;
  surface?: ArtifactPriorityEditSurface;
};

type MutableArtifactRow = {
  id?: unknown;
  status?: unknown;
  priority?: unknown;
  assigneeId?: unknown;
  statusMutation?: unknown;
};

type ExpectedValueReader<TValue> = (
  artifact: MutableArtifactRow
) => TValue | undefined;

export function withExpectedValueGuards(
  queryClient: QueryClient,
  documentId: string,
  body: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  return withExpectedAssigneeGuard(
    queryClient,
    documentId,
    withExpectedPriorityGuard(
      queryClient,
      documentId,
      withExpectedStatusGuard(queryClient, documentId, body)
    )
  );
}

function withExpectedStatusGuard(
  queryClient: QueryClient,
  documentId: string,
  body: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  if (body.status === undefined || body.expectedStatus !== undefined) {
    return body;
  }

  const expectedStatus = buildExpectedStatusById(queryClient, [documentId])?.[
    documentId
  ];
  return expectedStatus ? { ...body, expectedStatus } : body;
}

function withExpectedPriorityGuard(
  queryClient: QueryClient,
  documentId: string,
  body: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  if (body.priority === undefined || body.expectedPriority !== undefined) {
    return body;
  }

  const expectedPriorityById = buildExpectedPriorityById(queryClient, [
    documentId,
  ]);
  if (expectedPriorityById && documentId in expectedPriorityById) {
    return { ...body, expectedPriority: expectedPriorityById[documentId] };
  }
  return body;
}

function withExpectedAssigneeGuard(
  queryClient: QueryClient,
  documentId: string,
  body: Omit<UpdateDocumentInput, "id">
): Omit<UpdateDocumentInput, "id"> {
  if (body.assigneeId === undefined || body.expectedAssigneeId !== undefined) {
    return body;
  }

  const expectedAssigneeById = buildExpectedById(
    queryClient,
    [documentId],
    readExpectedAssigneeId
  );
  if (expectedAssigneeById && documentId in expectedAssigneeById) {
    return { ...body, expectedAssigneeId: expectedAssigneeById[documentId] };
  }
  return body;
}

export function withBatchExpectedStatusGuard(
  queryClient: QueryClient,
  input: BatchUpdateStatusInput
): BatchUpdateStatusInput {
  if (input.expectedStatusById) {
    return input;
  }

  const expectedStatusById = buildExpectedStatusById(
    queryClient,
    input.documentIds
  );
  return expectedStatusById ? { ...input, expectedStatusById } : input;
}

export function withBatchExpectedPriorityGuard(
  queryClient: QueryClient,
  input: BatchUpdatePriorityInput
): BatchUpdatePriorityInput {
  if (input.expectedPriorityById) {
    return input;
  }

  const expectedPriorityById = buildExpectedPriorityById(
    queryClient,
    input.documentIds
  );
  return expectedPriorityById ? { ...input, expectedPriorityById } : input;
}

function buildExpectedStatusById(
  queryClient: QueryClient,
  documentIds: string[]
): Record<string, string> | undefined {
  return buildExpectedById(queryClient, documentIds, readExpectedStatus);
}

function buildExpectedPriorityById(
  queryClient: QueryClient,
  documentIds: string[]
): ExpectedPriorityById | undefined {
  return buildExpectedById(queryClient, documentIds, readExpectedPriority);
}

function buildExpectedById<TValue>(
  queryClient: QueryClient,
  documentIds: string[],
  read: ExpectedValueReader<TValue>
): Record<string, TValue> | undefined {
  const unmatchedIds = new Set(documentIds);
  const expectedById: Record<string, TValue> = {};
  for (const documentId of documentIds) {
    collectArtifactExpectations(
      queryClient.getQueryData(documentKeys.detail(documentId)),
      { expectedById, read, unmatchedIds }
    );
  }

  if (unmatchedIds.size > 0) {
    const queriesNewestFirst = [...queryClient.getQueryCache().findAll()].sort(
      (left, right) => right.state.dataUpdatedAt - left.state.dataUpdatedAt
    );
    for (const query of queriesNewestFirst) {
      collectArtifactExpectations(query.state.data, {
        expectedById,
        read,
        unmatchedIds,
      });
      if (unmatchedIds.size === 0) {
        break;
      }
    }
  }

  return Object.keys(expectedById).length > 0 ? expectedById : undefined;
}

function collectArtifactExpectations<TValue>(
  value: unknown,
  scope: {
    expectedById: Record<string, TValue>;
    read: ExpectedValueReader<TValue>;
    unmatchedIds: Set<string>;
  },
  depth = 0
): void {
  const { expectedById, read, unmatchedIds } = scope;
  if (unmatchedIds.size === 0 || depth > ARTIFACT_STATUS_CACHE_SCAN_MAX_DEPTH) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectArtifactExpectations(item, scope, depth + 1);
    }
    return;
  }
  if (!isRecord(value)) {
    return;
  }

  const artifact = value as MutableArtifactRow;
  if (typeof artifact.id === "string" && unmatchedIds.has(artifact.id)) {
    const expected = read(artifact);
    if (expected !== undefined) {
      expectedById[artifact.id] = expected;
      unmatchedIds.delete(artifact.id);
    }
  }

  for (const child of Object.values(value)) {
    collectArtifactExpectations(child, scope, depth + 1);
  }
}

function readExpectedStatus(artifact: MutableArtifactRow): string | undefined {
  if (
    hasStatusMutationCapability(artifact) &&
    isArtifactStatus(artifact.status)
  ) {
    return artifact.status;
  }
  return undefined;
}

function readExpectedPriority(
  artifact: MutableArtifactRow
): Priority | null | undefined {
  if (!hasStatusMutationCapability(artifact)) {
    return undefined;
  }
  if (artifact.priority === null) {
    return null;
  }
  return isPriority(artifact.priority) ? artifact.priority : undefined;
}

function readExpectedAssigneeId(
  artifact: MutableArtifactRow
): string | null | undefined {
  if (!hasStatusMutationCapability(artifact)) {
    return undefined;
  }
  const { assigneeId } = artifact;
  return assigneeId === null || typeof assigneeId === "string"
    ? assigneeId
    : undefined;
}

function hasStatusMutationCapability(artifact: MutableArtifactRow): boolean {
  const capability = artifact.statusMutation;
  return (
    isRecord(capability) &&
    Array.isArray(capability.allowedStatuses) &&
    capability.expectedStatusField === "expectedStatus" &&
    capability.expectedStatusByIdField === "expectedStatusById"
  );
}

function isArtifactStatus(value: unknown): value is ArtifactStatus {
  return typeof value === "string" && ARTIFACT_STATUSES.has(value);
}

const ARTIFACT_STATUSES = new Set<string>([
  ...DOCUMENT_STATUS_OPTIONS,
  ...ISSUE_STATUS_OPTIONS,
]);
const ARTIFACT_STATUS_CACHE_SCAN_MAX_DEPTH = 8;
