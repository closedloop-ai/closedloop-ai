import type { BatchPriorityArtifactKind } from "./batch-priority-kind.ts";
import type { JsonObject, Priority } from "./common.ts";
import {
  DocumentStatusMutationErrorCode,
  type DocumentStatusMutationMissingDocument,
} from "./document-status-mutation.ts";
import type { ArtifactPriorityEditSurface } from "./priority-contract.ts";
import { Status, type StatusCode } from "./result.ts";

export const ArtifactPriorityMutationErrorCode = {
  ArtifactsNotFound: DocumentStatusMutationErrorCode.ArtifactsNotFound,
  StalePriority: "stale_priority",
} as const;
export type ArtifactPriorityMutationErrorCode =
  (typeof ArtifactPriorityMutationErrorCode)[keyof typeof ArtifactPriorityMutationErrorCode];

export type ArtifactPriorityMutationStalePriority = JsonObject & {
  documentId: string;
  currentPriority: Priority | null;
  expectedPriority: Priority | null;
};

export type ArtifactPriorityMutationErrorDetails = JsonObject & {
  missingDocuments?: DocumentStatusMutationMissingDocument[];
  stalePriorities?: ArtifactPriorityMutationStalePriority[];
};

export type ArtifactPriorityMutationError = {
  status: StatusCode;
  code: ArtifactPriorityMutationErrorCode;
  message: string;
  details?: ArtifactPriorityMutationErrorDetails;
};

export type ExpectedPriorityById = Record<string, Priority | null>;

export type BatchUpdateArtifactPriorityRequest = {
  kind?: BatchPriorityArtifactKind;
  documentIds: string[];
  priority: Priority | null;
  expectedPriorityById?: ExpectedPriorityById;
  surface?: ArtifactPriorityEditSurface;
};

export type UpdateArtifactPriorityRequest = {
  priority: Priority | null;
  expectedPriority?: Priority | null;
  surface?: ArtifactPriorityEditSurface;
};

export type UpdateBranchPriorityResponse = {
  id: string;
  priority: Priority | null;
};

export function stalePriorityConflict(
  stalePriorities: ArtifactPriorityMutationStalePriority[]
): ArtifactPriorityMutationError {
  return {
    status: Status.Conflict,
    code: ArtifactPriorityMutationErrorCode.StalePriority,
    message: "One or more documents changed before the priority update",
    details: { stalePriorities },
  };
}
