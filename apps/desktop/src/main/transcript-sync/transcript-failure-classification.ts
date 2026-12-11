import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import { syncReasonForHttpStatus } from "../agent-sync/sync-lane-cloud-health.js";
import { TranscriptSyncClientError } from "../transcript/desktop-transcripts-client.js";
import {
  classifyS3PutFailure,
  S3PutFailureClass,
  s3PutSyncReason,
} from "./transcript-s3-put-classification.js";
import {
  isLaneWideHttpStatus,
  isLaneWideTranscriptForbidden,
  TRANSCRIPT_LANE_STALL_CEILING_MS,
  TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES,
  type TranscriptFingerprint,
} from "./transcript-sync-types.js";
import type { TranscriptAttemptEvidence } from "./transcript-terminal-skip.js";

export function isLaneWideTranscriptFailure(error: unknown): boolean {
  return (
    error instanceof TranscriptSyncClientError &&
    (isLaneWideHttpStatus(error.status) ||
      isLaneWideTranscriptForbidden(error.forbiddenCode) ||
      (error.s3Upload === true &&
        classifyS3PutFailure(error.status, error.s3ErrorCode) ===
          S3PutFailureClass.Environmental))
  );
}

export function laneWideFailureLog(
  label: "failed" | "force-sync",
  fileKey: string,
  message: string,
  laneWide: boolean,
  retryCount: number,
  deadLetterSuffix: string
): string {
  if (label === "force-sync") {
    return `transcript ${fileKey} force-sync failed: ${message}`;
  }
  if (laneWide) {
    return `transcript ${fileKey} failed (cloud unavailable; retry budget held${deadLetterSuffix}): ${message}`;
  }
  return `transcript ${fileKey} failed (attempt ${retryCount}${deadLetterSuffix}): ${message}`;
}

export function transcriptFailureSyncReason(
  error: TranscriptSyncClientError
): SyncReason {
  const s3Reason =
    error.s3Upload === true
      ? s3PutSyncReason(error.status, error.s3ErrorCode)
      : undefined;
  if (s3Reason !== undefined) {
    return s3Reason;
  }
  const code = error.forbiddenCode;
  if (code === undefined) {
    return syncReasonForHttpStatus(error.status);
  }
  // biome-ignore lint/style/useDefaultSwitchClause: a default would silently re-fold a new code onto the status, which is the defect this function exists to remove.
  switch (code) {
    case TranscriptForbiddenCode.PolicyDisabled:
      return SyncReason.FeatureDisabled;
    case TranscriptForbiddenCode.NotOwned:
      return SyncReason.TargetNotOwned;
  }
}

export function isPreWindowTranscriptFailure(
  error: unknown,
  attempt: TranscriptAttemptEvidence
): boolean {
  return (
    !(error instanceof TranscriptSyncClientError) &&
    attempt.windowSha256 === undefined &&
    attempt.planEndOffset === undefined &&
    !attempt.planAnswered
  );
}

export function transcriptFailureRetryBudget(
  fp: TranscriptFingerprint,
  wallClockBound: boolean,
  now: string
) {
  const stalledSince = fp.laneStalledSince ?? now;
  const retryCount = wallClockBound ? fp.retryCount : fp.retryCount + 1;
  const clockExpired =
    Date.parse(now) - Date.parse(stalledSince) >=
    TRANSCRIPT_LANE_STALL_CEILING_MS;
  return {
    stalledSince,
    retryCount,
    terminalUsesClock: clockExpired || wallClockBound,
    deadEligible:
      clockExpired ||
      (!wallClockBound &&
        retryCount >= TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES),
  };
}
