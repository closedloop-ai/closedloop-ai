import { BATCH_MUTATION_ENTITY_LIMIT } from "./batch-mutation-limits.ts";
import type { JsonObject } from "./common.ts";
import { Status, type StatusCode } from "./result.ts";

export const BatchQuerySelectionErrorCode = {
  SelectionTooLarge: "selection_too_large",
  SelectionEmpty: "selection_empty",
  SelectionProjectNotFound: "selection_project_not_found",
  SelectionFilterRejected: "selection_filter_rejected",
} as const;
export type BatchQuerySelectionErrorCode =
  (typeof BatchQuerySelectionErrorCode)[keyof typeof BatchQuerySelectionErrorCode];

export const BATCH_QUERY_SELECTION_ERROR_STATUS: Readonly<
  Record<BatchQuerySelectionErrorCode, StatusCode>
> = {
  [BatchQuerySelectionErrorCode.SelectionTooLarge]: Status.BadRequest,
  [BatchQuerySelectionErrorCode.SelectionEmpty]: Status.BadRequest,
  [BatchQuerySelectionErrorCode.SelectionProjectNotFound]: Status.NotFound,
  [BatchQuerySelectionErrorCode.SelectionFilterRejected]: Status.BadRequest,
};

export const BATCH_QUERY_SELECTION_ERROR_MESSAGE: Readonly<
  Record<BatchQuerySelectionErrorCode, string>
> = {
  [BatchQuerySelectionErrorCode.SelectionTooLarge]:
    "The selected query matches more artifacts than one batch can carry",
  [BatchQuerySelectionErrorCode.SelectionEmpty]:
    "The selected query matches no artifacts",
  [BatchQuerySelectionErrorCode.SelectionProjectNotFound]:
    "The selected query names a project that was not found",
  [BatchQuerySelectionErrorCode.SelectionFilterRejected]:
    "The selected query could not be resolved",
};

export type BatchQuerySelectionErrorDetails = JsonObject & {
  limit: number;
  resolvedTotal?: number;
  reason?: string;
};

export type BatchQuerySelectionError = {
  status: StatusCode;
  code: BatchQuerySelectionErrorCode;
  message: string;
  details: BatchQuerySelectionErrorDetails;
};

export function batchQuerySelectionError(
  code: BatchQuerySelectionErrorCode,
  details: Omit<BatchQuerySelectionErrorDetails, "limit">
): BatchQuerySelectionError {
  return {
    status: BATCH_QUERY_SELECTION_ERROR_STATUS[code],
    code,
    message: BATCH_QUERY_SELECTION_ERROR_MESSAGE[code],
    details: { ...details, limit: BATCH_MUTATION_ENTITY_LIMIT },
  };
}
