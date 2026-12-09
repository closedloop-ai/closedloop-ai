import type { JsonObject } from "./common.ts";
import { Status } from "./result.ts";

export const DocumentFieldMutationErrorCode = {
  StaleTitle: "stale_title",
  StaleAssigneeId: "stale_assignee_id",
} as const;
export type DocumentFieldMutationErrorCode =
  (typeof DocumentFieldMutationErrorCode)[keyof typeof DocumentFieldMutationErrorCode];

export type DocumentStaleTitle = JsonObject & {
  documentId: string;
  currentTitle: string;
  expectedTitle: string;
};

export type DocumentStaleAssigneeId = JsonObject & {
  documentId: string;
  currentAssigneeId: string | null;
  expectedAssigneeId: string | null;
};

export type DocumentFieldMutationErrorDetails = JsonObject & {
  staleTitles?: DocumentStaleTitle[];
  staleAssigneeIds?: DocumentStaleAssigneeId[];
};

export type DocumentFieldMutationError = {
  status: typeof Status.Conflict;
  code: DocumentFieldMutationErrorCode;
  message: string;
  details: DocumentFieldMutationErrorDetails;
};

export function staleDocumentTitleConflict(
  staleTitle: DocumentStaleTitle
): DocumentFieldMutationError {
  return {
    status: Status.Conflict,
    code: DocumentFieldMutationErrorCode.StaleTitle,
    message: "One or more documents changed before the title update",
    details: { staleTitles: [staleTitle] },
  };
}

export function staleDocumentAssigneeConflict(
  staleAssigneeId: DocumentStaleAssigneeId
): DocumentFieldMutationError {
  return {
    status: Status.Conflict,
    code: DocumentFieldMutationErrorCode.StaleAssigneeId,
    message: "One or more documents changed before the assignee update",
    details: { staleAssigneeIds: [staleAssigneeId] },
  };
}
