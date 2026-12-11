import { z } from "zod";
import { ArtifactPriorityMutationErrorCode } from "./artifact-priority-mutation.ts";
import type { JsonObject } from "./common.ts";
import { DocumentStatusMutationErrorCode } from "./document-status-mutation.ts";
import { Status } from "./result.ts";

export const BatchItemFailureCode = {
  GitHubStatusMappingUnavailable:
    DocumentStatusMutationErrorCode.GitHubStatusMappingUnavailable,
  ArtifactsNotFound: DocumentStatusMutationErrorCode.ArtifactsNotFound,
  InvalidStatusForSubtype:
    DocumentStatusMutationErrorCode.InvalidStatusForSubtype,
  StaleStatus: DocumentStatusMutationErrorCode.StaleStatus,
  StalePriority: ArtifactPriorityMutationErrorCode.StalePriority,
  BatchRefused: "batch_refused",
  OutcomeUnknown: "outcome_unknown",
} as const;
export type BatchItemFailureCode =
  (typeof BatchItemFailureCode)[keyof typeof BatchItemFailureCode];

export const BatchItemFailureStatus = {
  BadRequest: Status.BadRequest,
  NotFound: Status.NotFound,
  Conflict: Status.Conflict,
  FailedDependency: 424,
  ServerError: Status.Error,
} as const;
export type BatchItemFailureStatus =
  (typeof BatchItemFailureStatus)[keyof typeof BatchItemFailureStatus];

export const BATCH_ITEM_APPLIED_STATUS = 200;

export const BatchItemAppliedOutcome = {
  Removed: "removed",
  NotPresent: "not_present",
  Unchanged: "unchanged",
  Added: "added",
  AlreadyPresent: "already_present",
} as const;
export type BatchItemAppliedOutcome =
  (typeof BatchItemAppliedOutcome)[keyof typeof BatchItemAppliedOutcome];

export const BATCH_ITEM_FAILURE_STATUS: Readonly<
  Record<BatchItemFailureCode, BatchItemFailureStatus>
> = {
  [BatchItemFailureCode.GitHubStatusMappingUnavailable]:
    BatchItemFailureStatus.BadRequest,
  [BatchItemFailureCode.ArtifactsNotFound]: BatchItemFailureStatus.NotFound,
  [BatchItemFailureCode.InvalidStatusForSubtype]:
    BatchItemFailureStatus.BadRequest,
  [BatchItemFailureCode.StaleStatus]: BatchItemFailureStatus.Conflict,
  [BatchItemFailureCode.StalePriority]: BatchItemFailureStatus.Conflict,
  [BatchItemFailureCode.BatchRefused]: BatchItemFailureStatus.FailedDependency,
  [BatchItemFailureCode.OutcomeUnknown]: BatchItemFailureStatus.ServerError,
};

export const BATCH_ITEM_FAILURE_MESSAGE: Readonly<
  Record<BatchItemFailureCode, string>
> = {
  [BatchItemFailureCode.GitHubStatusMappingUnavailable]:
    "GitHub status mapping unavailable.",
  [BatchItemFailureCode.ArtifactsNotFound]: "This artifact was not found.",
  [BatchItemFailureCode.InvalidStatusForSubtype]:
    "This artifact's type does not allow that status.",
  [BatchItemFailureCode.StaleStatus]:
    "This artifact's status changed before the update.",
  [BatchItemFailureCode.StalePriority]:
    "This artifact's priority changed before the update.",
  [BatchItemFailureCode.BatchRefused]:
    "This item was not applied because another item in the batch failed.",
  [BatchItemFailureCode.OutcomeUnknown]:
    "The server could not confirm whether this item was applied.",
};

export type BatchItemApplied = {
  id: string;
  status: typeof BATCH_ITEM_APPLIED_STATUS;
  outcome?: BatchItemAppliedOutcome;
  priorProjectId?: string;
};

export type BatchItemFailed = {
  id: string;
  status: BatchItemFailureStatus;
  code: BatchItemFailureCode;
  message: string;
  details?: JsonObject;
};

export type BatchItemResult = BatchItemApplied | BatchItemFailed;

export type BatchMutationResponse = {
  results: BatchItemResult[];
  transactionId?: string;
};

export function batchItemApplied(id: string): BatchItemApplied {
  return { id, status: BATCH_ITEM_APPLIED_STATUS };
}

export function batchItemAppliedWithOutcome(
  id: string,
  outcome: BatchItemAppliedOutcome
): BatchItemApplied {
  return {
    id,
    status: BATCH_ITEM_APPLIED_STATUS,
    outcome,
  };
}

export function batchItemFailed(
  id: string,
  code: BatchItemFailureCode,
  details?: JsonObject
): BatchItemFailed {
  return {
    id,
    status: BATCH_ITEM_FAILURE_STATUS[code],
    code,
    message: BATCH_ITEM_FAILURE_MESSAGE[code],
    ...(details === undefined ? {} : { details }),
  };
}

const batchItemAppliedSchema = z.object({
  id: z.string(),
  status: z.literal(BATCH_ITEM_APPLIED_STATUS),
  code: z.undefined().optional(),
  outcome: z.enum(BatchItemAppliedOutcome).optional().catch(undefined),
  priorProjectId: z.uuid().optional().catch(undefined),
});

const batchItemFailedSchema = z.object({
  id: z.string(),
  status: z.number().int(),
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const batchMutationResponseSchema = z.object({
  results: z.array(z.union([batchItemAppliedSchema, batchItemFailedSchema])),
  transactionId: z.string().optional(),
});

const KNOWN_BATCH_ITEM_FAILURE_CODES: ReadonlySet<string> = new Set(
  Object.values(BatchItemFailureCode)
);

export function resolveBatchItemFailureCode(
  raw: string
): BatchItemFailureCode | null {
  return isBatchItemFailureCode(raw) ? raw : null;
}

function isBatchItemFailureCode(raw: string): raw is BatchItemFailureCode {
  return KNOWN_BATCH_ITEM_FAILURE_CODES.has(raw);
}

export function batchItemProjectClearResult(
  id: string,
  priorProjectId: string | null
): BatchItemApplied {
  if (priorProjectId === null) {
    return batchItemAppliedWithOutcome(id, BatchItemAppliedOutcome.NotPresent);
  }
  return {
    ...batchItemAppliedWithOutcome(id, BatchItemAppliedOutcome.Removed),
    priorProjectId,
  };
}
