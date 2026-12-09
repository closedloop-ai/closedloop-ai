import {
  isMaterializedTranscriptHarness,
  TranscriptForbiddenCode,
} from "@repo/api/src/types/desktop-transcripts";
import type { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { exponentialBackoffMs } from "../../shared/exponential-backoff.js";
import {
  LANE_STALL_CEILING_MS,
  LANE_STALL_MAX_RETRY_MS,
  LANE_STALL_RETRY_FLOOR_MS,
  type LaneStallSchedule,
  laneStallDelayMs,
  laneStallRetryMs,
} from "../../shared/lane-stall-clock.js";
import {
  chargesItemBudget,
  classifySyncFailure,
  TRANSCRIPT_CONTROL_ROUTE_PROFILE,
} from "../../shared/sync-failure-classification.js";
import type {
  TranscriptSyncClass,
  TranscriptSyncStatus,
} from "../../shared/transcript-sync-status-contract.js";

export type {
  TranscriptSyncClass,
  TranscriptSyncStatus,
} from "../../shared/transcript-sync-status-contract.js";

export const TranscriptSourceHarness = {
  Claude: "claude",
  Codex: "codex",
  OpenCode: "opencode",
} as const;
export type TranscriptSourceHarness =
  (typeof TranscriptSourceHarness)[keyof typeof TranscriptSourceHarness];

export function isBatchMaterializedHarness(sourceHarness: string): boolean {
  return isMaterializedTranscriptHarness(sourceHarness);
}

const LIVE_ENQUEUEABLE_BY_HARNESS = {
  [TranscriptSourceHarness.Claude]: true,
  [TranscriptSourceHarness.Codex]: true,
  [TranscriptSourceHarness.OpenCode]: false,
} satisfies Record<TranscriptSourceHarness, boolean>;

export function toRawTranscriptSourceHarness(
  harness: string
): TranscriptSourceHarness | null {
  if (!Object.hasOwn(LIVE_ENQUEUEABLE_BY_HARNESS, harness)) {
    return null;
  }
  const known = harness as TranscriptSourceHarness;
  return LIVE_ENQUEUEABLE_BY_HARNESS[known] ? known : null;
}

export const TRANSCRIPT_MAIN_FILE_KEY = "main";

export function subagentFileKey(fileId: string): string {
  return `subagent:${fileId}`;
}

export type TranscriptFileRef = {
  externalSessionId: string;
  fileKey: string;
  sourceHarness: TranscriptSourceHarness;
  sourcePath: string;
};

export type TranscriptFileStat = {
  size: number;
  mtimeMs: number;
  birthtimeMs?: number;
};

export type TranscriptFingerprint = {
  externalSessionId: string;
  fileKey: string;
  sourceHarness: string;
  sourcePath: string;
  sourcePathHash: string;
  lastMtimeMs: number | null;
  lastSize: number | null;
  syncedByteOffset: number;
  syncedSha256: string | null;
  storedEtag: string | null;
  syncedComputeTargetId: string | null;
  status: TranscriptSyncStatus;
  syncClass: TranscriptSyncClass;
  retryCount: number;
  missingSourceCount: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  laneStalledSince: string | null;
  /**
   * ISS-14763: the recorded reason this row's cloud archive is known to stop
   * short of its file, or null. Optional only so fingerprint fixtures that
   * predate it still type; every store read carries it.
   */
  archiveOwedCause?: string | null;
  /**
   * ISS-14763: the compute target `archiveOwedCause` was recorded under, or
   * null for a `line_over_cap` cause or one recorded while the target was
   * unknown. Optional for the same reason.
   */
  archiveOwedCauseComputeTargetId?: string | null;
};

export type TranscriptMainBlobState = {
  externalSessionId: string;
  status: TranscriptSyncStatus;
  syncedByteOffset: number;
  syncedComputeTargetId: string | null;
  cloudUploadedAt: string | null;
  cloudUploadedComputeTargetId: string | null;
  terminalSkipReason: TranscriptSkipReason | null;
};

const REDACTED_ARCHIVE_CURSOR_SUFFIX = "#redacted-jsonl-v1";

export function redactedArchiveCursorTargetId(computeTargetId: string): string {
  return `${computeTargetId}${REDACTED_ARCHIVE_CURSOR_SUFFIX}`;
}

export function isRedactedArchiveCursorForComputeTarget(
  syncedComputeTargetId: string | null,
  computeTargetId: string
): boolean {
  return (
    syncedComputeTargetId === redactedArchiveCursorTargetId(computeTargetId)
  );
}

export function transcriptCursorMatchesComputeTarget(
  syncedComputeTargetId: string | null,
  computeTargetId: string
): boolean {
  return isRedactedArchiveCursorForComputeTarget(
    syncedComputeTargetId,
    computeTargetId
  );
}

export function transcriptQueueKey(
  externalSessionId: string,
  fileKey: string
): string {
  return `${externalSessionId}/${fileKey}`;
}

export const TRANSCRIPT_SYNC_TICK_INTERVAL_MS = 5000;

export const TRANSCRIPT_SYNC_SWEEP_INTERVAL_MS = 30 * 60_000;

export const TRANSCRIPT_SYNC_ACTIVITY_DEBOUNCE_MS = 5 * 60_000;

export const TRANSCRIPT_SYNC_CONCURRENCY = 2;

export const TRANSCRIPT_SYNC_MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

export const TRANSCRIPT_SYNC_RETRY_BASE_MS = 30_000;

export const TRANSCRIPT_SYNC_RETRY_MAX_MS = 15 * 60_000;

export const TRANSCRIPT_SYNC_MAX_CONSECUTIVE_FAILURES = 5;

export const TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS = 3;

export const TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS = 10;

export const TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX =
  "skipped: local transcript source gone" as const;

/**
 * `lastError` prefix stamped on a dead-letter that fired because the whole FILE
 * exceeded {@link TRANSCRIPT_SYNC_MAX_FILE_BYTES} (FEA-3489 / PRD-536). This is
 * the ONLY dead reason a user-initiated force-archive can fix: the size cap is a
 * local backstop the per-file `bypassSizeCap` override waives, whereas the two
 * OTHER terminal reasons on this lane, `source_gone`
 * ({@link TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX}) and a line-cap skip at the
 * end of the automatic ladder (which carries no such prefix), are NOT fixable by
 * re-uploading the same bytes, so the force-archive path must NOT revive them.
 * `forcedSyncRevivableWhere` (`transcript-sync-settle.ts`), which
 * `TranscriptSyncStore.reviveForForcedSync` uses, has two arms: a dead row whose
 * `lastError` starts with this prefix, and a `failed` row at offset 0 with
 * `line_over_cap` recorded on a file still over the cap (ISS-14763), which has
 * no `lastError` condition. The prefix is shared by the producer (executor) and
 * the first arm; keep them in lockstep.
 */
export const TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX =
  "skipped: transcript file exceeds size cap" as const;

export function transcriptRetryDelayMs(retryCount: number): number {
  return exponentialBackoffMs(
    retryCount,
    TRANSCRIPT_SYNC_RETRY_BASE_MS,
    TRANSCRIPT_SYNC_RETRY_MAX_MS
  );
}

export function isoAfter(nowIso: string, deltaMs: number): string {
  return new Date(Date.parse(nowIso) + deltaMs).toISOString();
}

export function missingSourceAttemptLimit(sourceHarness: string): number {
  return isBatchMaterializedHarness(sourceHarness)
    ? TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS
    : TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS;
}

export const TRANSCRIPT_UPLOAD_LEASE_MS = 60 * 60_000;

export const TRANSCRIPT_LANE_STALL_CEILING_MS = LANE_STALL_CEILING_MS;

export const TRANSCRIPT_LANE_STALL_RETRY_MS = LANE_STALL_RETRY_FLOOR_MS;

export function isLaneWideHttpStatus(status: number | undefined): boolean {
  if (status === undefined) {
    return true;
  }
  return !chargesItemBudget(
    classifySyncFailure(TRANSCRIPT_CONTROL_ROUTE_PROFILE, status)
  );
}

export const TRANSCRIPT_LANE_STALL_MAX_RETRY_MS = LANE_STALL_MAX_RETRY_MS;

const TRANSCRIPT_LANE_STALL_SCHEDULE: LaneStallSchedule = {
  floorMs: TRANSCRIPT_LANE_STALL_RETRY_MS,
  maxRetryMs: TRANSCRIPT_LANE_STALL_MAX_RETRY_MS,
  ceilingMs: TRANSCRIPT_LANE_STALL_CEILING_MS,
};

export function transcriptLaneStallRetryMs(stallAgeMs: number): number {
  return laneStallRetryMs(stallAgeMs, TRANSCRIPT_LANE_STALL_SCHEDULE);
}

export function transcriptLaneStallDelayMs(input: {
  stalledSinceMs: number;
  nowMs: number;
  retryAfterMs?: number;
}): number {
  return laneStallDelayMs({
    stalledSinceMs: input.stalledSinceMs,
    nowMs: input.nowMs,
    retryAfterMs: input.retryAfterMs,
    schedule: TRANSCRIPT_LANE_STALL_SCHEDULE,
  });
}

export function isLaneWideTranscriptForbidden(
  code: TranscriptForbiddenCode | undefined
): boolean {
  if (code === undefined) {
    return false;
  }
  // biome-ignore lint/style/useDefaultSwitchClause: a default would hide contract growth behind an inherited classification — the thing this switch exists to prevent.
  switch (code) {
    case TranscriptForbiddenCode.NotOwned:
      return true;
    case TranscriptForbiddenCode.PolicyDisabled:
      return true;
  }
}

export type TranscriptAccountHold = {
  isHeld(mtimeMs: number | null): boolean;
};
