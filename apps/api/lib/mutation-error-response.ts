import type { AgentSessionFieldMutationError } from "@repo/api/src/types/agent-session-field-mutation";
import type { ArtifactPriorityMutationError } from "@repo/api/src/types/artifact-priority-mutation";
import type { ArtifactRowFieldMutationError } from "@repo/api/src/types/artifact-row-field-edit";
import type { DocumentFieldMutationError } from "@repo/api/src/types/document-field-mutation";
import type { DocumentStatusMutationError } from "@repo/api/src/types/document-status-mutation";
import type { ProjectFieldMutationError } from "@repo/api/src/types/project-field-mutation";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
} from "@/lib/route-utils";

export function statusMutationErrorResponse(
  error:
    | DocumentStatusMutationError
    | ArtifactPriorityMutationError
    | ArtifactRowFieldMutationError
    | AgentSessionFieldMutationError
    | DocumentFieldMutationError
    | ProjectFieldMutationError
) {
  const metadata = {
    code: error.code,
    ...(error.details ? { details: error.details } : {}),
  };
  switch (error.status) {
    case 400:
      return badRequestResponse(error.message, metadata);
    case 404:
      return notFoundResponse("Artifact", metadata);
    case 409:
      return conflictResponse(error.message, metadata);
    default:
      return errorResponse(error.message, error, error.status, metadata);
  }
}
