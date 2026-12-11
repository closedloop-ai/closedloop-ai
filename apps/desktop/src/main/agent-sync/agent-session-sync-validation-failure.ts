import {
  type AgentSessionSyncMode,
  SYNC_ACK_DETAIL_MAX_CHARS,
} from "@repo/api/src/types/agent-session";
import { DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID } from "@repo/api/src/types/desktop-sync-ack-detail";
import type { BoundedFailureFoldConfig } from "./agent-session-sync-ack-fold.js";
import {
  MAX_CHUNK_ENVELOPE_DEAD_LETTERS,
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  VALIDATION_FAILED_BACKOFF_MS,
} from "./agent-session-sync-backoff-policy.js";
import type { AgentSessionSyncBatch } from "./agent-session-sync-contract.js";
import { sanitizeUntrustedServerText } from "./agent-session-sync-service-helpers.js";

export const VALIDATION_FAILED_REASON = "validation_failed" as const;
export const CHUNK_VALIDATION_FAILED_REASON =
  "chunk_validation_failed" as const;
export const CHUNK_VALIDATION_EXHAUSTED_REASON =
  "chunk_validation_exhausted" as const;

export function isValidationFailureReason(reason: string | null): boolean {
  return (
    reason === VALIDATION_FAILED_REASON ||
    reason === CHUNK_VALIDATION_FAILED_REASON ||
    reason === CHUNK_VALIDATION_EXHAUSTED_REASON
  );
}

export const ValidationFailureClass = {
  LaneWide: "lane_wide",
  Bisect: "bisect",
  ChunkEnvelope: "chunk_envelope",
  Row: "row",
} as const;

export type ValidationFailureClass =
  (typeof ValidationFailureClass)[keyof typeof ValidationFailureClass];

export function isMultiPartSyncEnvelope(batch: AgentSessionSyncBatch): boolean {
  return batch.sessions.some((session) => (session.chunk?.total ?? 1) > 1);
}

export function capBatchForBisection(
  candidateIds: string[],
  bisectIds: ReadonlySet<string>
): string[] {
  if (candidateIds.length <= 1 || bisectIds.size === 0) {
    return candidateIds;
  }
  return bisectIds.has(candidateIds[0]) ? [candidateIds[0]] : candidateIds;
}

export function classifyValidationFailure(
  idCount: number,
  multiPartEnvelope: boolean,
  detail?: string
): ValidationFailureClass {
  if (laneWideValidationDetail(detail) !== undefined) {
    return ValidationFailureClass.LaneWide;
  }
  if (idCount > 1) {
    return ValidationFailureClass.Bisect;
  }
  return multiPartEnvelope
    ? ValidationFailureClass.ChunkEnvelope
    : ValidationFailureClass.Row;
}

const MAX_LOGGED_DETAIL_CHARS = SYNC_ACK_DETAIL_MAX_CHARS;

export type ValidationFailureInput = {
  syncMode: AgentSessionSyncMode;
  ids: string[];
  payloadBytes: number;
  multiPartEnvelope: boolean;
  detail?: string;
};

export type ValidationFailureDeps = {
  counter: Map<string, number>;
  recoverableDeadLetterCountFor: (id: string) => number;
  markForBisection: (ids: string[], retryDeadlineMs: number) => void;
  clearBisectionFlag: (id: string) => void;
  applyBoundedFold: (config: BoundedFailureFoldConfig) => void;
  logInfo: (message: string) => void;
  formatBytes: (bytes: number) => string;
};

export function applyValidationFailure(
  input: ValidationFailureInput,
  deps: ValidationFailureDeps
): void {
  const { syncMode, ids, payloadBytes, multiPartEnvelope, detail } = input;
  const failureClass = classifyValidationFailure(
    ids.length,
    multiPartEnvelope,
    detail
  );
  const bytes = deps.formatBytes(payloadBytes);
  const detailSuffix = formatServerDetailSuffix(detail);

  const laneWideDetail = laneWideValidationDetail(detail);
  if (laneWideDetail !== undefined) {
    deferLaneWide(input, deps, detailSuffix, laneWideDetail);
    return;
  }

  if (failureClass === ValidationFailureClass.Bisect) {
    deps.markForBisection(ids, Date.now() + VALIDATION_FAILED_BACKOFF_MS);
    deps.logInfo(
      `agent-session batch (${syncMode}, ~${bytes}) validation_failed on ${ids.length} sessions${detailSuffix}; ` +
        `bisecting to isolate the invalid row — re-sending each singly after ${Math.round(VALIDATION_FAILED_BACKOFF_MS / 1000)}s`
    );
    return;
  }

  deps.clearBisectionFlag(ids[0]);

  const isChunkEnvelope = failureClass === ValidationFailureClass.ChunkEnvelope;
  const reDrivesLeft =
    deps.recoverableDeadLetterCountFor(ids[0]) <
    MAX_CHUNK_ENVELOPE_DEAD_LETTERS;
  const recoverable = isChunkEnvelope && reDrivesLeft;
  if (detailSuffix || isChunkEnvelope) {
    deps.logInfo(
      `agent-session ${ids[0]} (${syncMode}, ~${bytes}) rejected as validation_failed${detailSuffix}; ` +
        `attributed to the ${isChunkEnvelope ? "multi-part envelope" : "row itself"}` +
        (recoverable
          ? " — re-drivable"
          : " — terminal once the budget is spent")
    );
  }
  deps.applyBoundedFold({
    ids,
    syncMode,
    payloadBytes,
    counter: deps.counter,
    maxConsecutive: MAX_CONSECUTIVE_VALIDATION_FAILED,
    reason: chunkFailureReason(isChunkEnvelope, recoverable),
    recoverable,
    backoffMs: VALIDATION_FAILED_BACKOFF_MS,
    recordOutboxOnDefer: true,
  });
}

function chunkFailureReason(
  isChunkEnvelope: boolean,
  recoverable: boolean
): string {
  if (!isChunkEnvelope) {
    return VALIDATION_FAILED_REASON;
  }
  return recoverable
    ? CHUNK_VALIDATION_FAILED_REASON
    : CHUNK_VALIDATION_EXHAUSTED_REASON;
}

function formatServerDetailSuffix(detail: string | undefined): string {
  const sanitized =
    detail === undefined
      ? undefined
      : sanitizeUntrustedServerText(detail, MAX_LOGGED_DETAIL_CHARS);
  return sanitized ? ` (server detail: ${sanitized})` : "";
}

export const ValidationFailureDetail = {
  SchemaVersionInvalid: "schema_version_invalid",
  ComputeTargetIdInvalid: DESKTOP_SYNC_ACK_REASON_COMPUTE_TARGET_ID_INVALID,
} as const;

export type ValidationFailureDetail =
  (typeof ValidationFailureDetail)[keyof typeof ValidationFailureDetail];

const LANE_WIDE_VALIDATION_DETAILS = Object.values(ValidationFailureDetail);

export function laneWideValidationDetail(
  detail?: string
): ValidationFailureDetail | undefined {
  return LANE_WIDE_VALIDATION_DETAILS.find((member) => member === detail);
}

const LANE_WIDE_DEFER_CLAUSE: Record<ValidationFailureDetail, string> = {
  [ValidationFailureDetail.SchemaVersionInvalid]:
    "the server rejected the batch SCHEMA VERSION, not any session in it, so this is lane-wide and every retry budget is left intact until one side is upgraded",
  [ValidationFailureDetail.ComputeTargetIdInvalid]:
    "the server rejected the lane's computeTargetId, not any session in it, so this is lane-wide and every retry budget is left intact until the connection is re-established",
};

function deferLaneWide(
  input: ValidationFailureInput,
  deps: ValidationFailureDeps,
  detailSuffix: string,
  laneWideDetail: ValidationFailureDetail
): void {
  const { syncMode, ids, payloadBytes } = input;
  deps.applyBoundedFold({
    ids,
    syncMode,
    payloadBytes,
    counter: deps.counter,
    maxConsecutive: MAX_CONSECUTIVE_VALIDATION_FAILED,
    reason: laneWideDetail,
    recoverable: true,
    backoffMs: VALIDATION_FAILED_BACKOFF_MS,
    recordOutboxOnDefer: false,
    countsToward: false,
    deferLabel:
      `rejected as validation_failed${detailSuffix} — ` +
      LANE_WIDE_DEFER_CLAUSE[laneWideDetail],
  });
}
