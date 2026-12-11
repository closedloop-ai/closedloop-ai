import type { ArtifactPriorityMutationError } from "@repo/api/src/types/artifact-priority-mutation";
import { stalePriorityConflict } from "@repo/api/src/types/artifact-priority-mutation";
import type { Priority } from "@repo/api/src/types/common";
import {
  type DocumentFieldMutationError,
  staleDocumentAssigneeConflict,
} from "@repo/api/src/types/document-field-mutation";
import {
  type DocumentStatusMutationError,
  DocumentStatusMutationErrorCode,
  STALE_STATUS_CONFLICT_MESSAGE,
} from "@repo/api/src/types/document-status-mutation";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import type {
  ProjectStatus,
  UpdateProjectInput,
} from "@repo/api/src/types/project";
import {
  type ProjectFieldMutationError,
  staleProjectDescriptionConflict,
  staleProjectNameConflict,
} from "@repo/api/src/types/project-field-mutation";
import { Status } from "@repo/api/src/types/result";

export type ProjectBeforeImage = {
  status: ProjectStatus;
  priority: Priority | null;
  name: string;
  description: string | null;
  assigneeId: string | null;
};

export type ProjectUpdateConflict =
  | ProjectFieldMutationError
  | DocumentStatusMutationError
  | ArtifactPriorityMutationError
  | DocumentFieldMutationError;

export function staleProjectField(
  projectId: string,
  previous: ProjectBeforeImage,
  input: Omit<UpdateProjectInput, "id">
): ProjectUpdateConflict | null {
  return (
    staleProjectText(projectId, previous, input) ??
    staleProjectWorkField(projectId, previous, input)
  );
}

function staleProjectText(
  projectId: string,
  previous: ProjectBeforeImage,
  input: Omit<UpdateProjectInput, "id">
): ProjectFieldMutationError | null {
  const { expectedName, expectedDescription } = input;
  if (
    expectedName !== undefined &&
    isStaleExpectation(previous.name, input.name, expectedName)
  ) {
    return staleProjectNameConflict({
      projectId,
      currentName: previous.name,
      expectedName,
    });
  }
  const currentDescription = previous.description ?? "";
  if (
    expectedDescription !== undefined &&
    isStaleExpectation(
      currentDescription,
      input.description,
      expectedDescription
    )
  ) {
    return staleProjectDescriptionConflict({
      projectId,
      currentDescription,
      expectedDescription,
    });
  }
  return null;
}

function staleProjectWorkField(
  projectId: string,
  previous: ProjectBeforeImage,
  input: Omit<UpdateProjectInput, "id">
): ProjectUpdateConflict | null {
  const { expectedStatus, expectedPriority, expectedAssigneeId } = input;
  if (
    expectedStatus !== undefined &&
    isStaleExpectation(previous.status, input.status, expectedStatus)
  ) {
    return {
      status: Status.Conflict,
      code: DocumentStatusMutationErrorCode.StaleStatus,
      message: STALE_STATUS_CONFLICT_MESSAGE,
      details: {
        staleStatuses: [
          {
            documentId: projectId,
            currentStatus: previous.status,
            expectedStatus,
          },
        ],
      },
    };
  }
  if (
    expectedPriority !== undefined &&
    isStaleExpectation(previous.priority, input.priority, expectedPriority)
  ) {
    return stalePriorityConflict([
      {
        documentId: projectId,
        currentPriority: previous.priority,
        expectedPriority,
      },
    ]);
  }
  if (
    expectedAssigneeId !== undefined &&
    isStaleExpectation(
      previous.assigneeId,
      input.assigneeId,
      expectedAssigneeId
    )
  ) {
    return staleDocumentAssigneeConflict({
      documentId: projectId,
      currentAssigneeId: previous.assigneeId,
      expectedAssigneeId,
    });
  }
  return null;
}
