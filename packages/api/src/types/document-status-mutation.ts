import type { JsonObject } from "./common.ts";
import type { ArtifactStatus } from "./document.ts";
import type { StatusCode } from "./result.ts";

export const DocumentStatusMutationErrorCode = {
  GitHubStatusMappingUnavailable: "github_status_mapping_unavailable",
  ArtifactsNotFound: "artifacts_not_found",
  InvalidReference: "invalid_reference",
  InvalidStatusForSubtype: "invalid_status_for_subtype",
  StaleStatus: "stale_status",
} as const;
export type DocumentStatusMutationErrorCode =
  (typeof DocumentStatusMutationErrorCode)[keyof typeof DocumentStatusMutationErrorCode];

export const STALE_STATUS_CONFLICT_MESSAGE =
  "One or more documents changed before the status update";

export const DocumentStatusMutationOperation = {
  Single: "single",
  Bulk: "bulk",
} as const;
export type DocumentStatusMutationOperation =
  (typeof DocumentStatusMutationOperation)[keyof typeof DocumentStatusMutationOperation];

export type DocumentStatusMutationPermissions = Record<
  DocumentStatusMutationOperation,
  boolean
>;

export type DocumentStatusMutationCapability = {
  allowedStatuses: ArtifactStatus[];
  expectedStatusField: "expectedStatus";
  expectedStatusByIdField: "expectedStatusById";
  permissions?: DocumentStatusMutationPermissions;
};

export type DocumentStatusMutationStaleStatus = JsonObject & {
  documentId: string;
  currentStatus: string;
  expectedStatus: string;
};

export type DocumentStatusMutationInvalidStatus = JsonObject & {
  documentId: string;
  currentStatus: string;
  targetStatus: string;
  subtype: string | null;
  allowedStatuses: ArtifactStatus[];
};

export type DocumentStatusMutationMissingDocument = JsonObject & {
  documentId: string;
};

export type DocumentStatusMutationErrorDetails = JsonObject & {
  missingDocuments?: DocumentStatusMutationMissingDocument[];
  invalidStatuses?: DocumentStatusMutationInvalidStatus[];
  staleStatuses?: DocumentStatusMutationStaleStatus[];
};

export type DocumentStatusMutationError = {
  status: StatusCode;
  code: DocumentStatusMutationErrorCode;
  message: string;
  details?: DocumentStatusMutationErrorDetails;
};

export type DocumentStatusTransition = {
  documentId: string;
  before: string;
  after: string;
};

export type BatchUpdateDocumentStatusRequest = {
  documentIds: string[];
  status: ArtifactStatus;
  expectedStatusById?: Record<string, string>;
};

export type BatchUpdateDocumentStatusResult = {
  updatedIds: string[];
  changedIds: string[];
  transitions: DocumentStatusTransition[];
};
