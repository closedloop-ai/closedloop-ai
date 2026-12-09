import {
  asTranscriptSyncClass,
  asTranscriptSyncStatus,
  TranscriptSyncClass,
  TranscriptSyncStatus,
} from "../../shared/transcript-sync-status-contract.js";
import {
  type TranscriptFingerprint,
  transcriptQueueKey,
} from "../transcript-sync/transcript-sync-types.js";

export type TranscriptRow = {
  externalSessionId: string;
  fileKey: string;
  sourceHarness: string;
  sourcePath: string;
  sourcePathHash: string;
  lastMtimeMs: bigint | null;
  lastSize: bigint | null;
  syncedByteOffset: bigint;
  syncedSha256: string | null;
  storedEtag: string | null;
  syncedComputeTargetId: string | null;
  status: string;
  syncClass: string;
  retryCount: number;
  missingSourceCount: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  laneStalledSince: string | null;
  /** ISS-14763: optional only so row fixtures predating it still type. */
  archiveOwedCause?: string | null;
  archiveOwedCauseComputeTargetId?: string | null;
};

export const TRANSCRIPT_FINGERPRINT_SELECT = {
  externalSessionId: true,
  fileKey: true,
  sourceHarness: true,
  sourcePath: true,
  sourcePathHash: true,
  lastMtimeMs: true,
  lastSize: true,
  syncedByteOffset: true,
  syncedSha256: true,
  storedEtag: true,
  syncedComputeTargetId: true,
  status: true,
  syncClass: true,
  retryCount: true,
  missingSourceCount: true,
  nextAttemptAt: true,
  lastError: true,
  laneStalledSince: true,
  archiveOwedCause: true,
  archiveOwedCauseComputeTargetId: true,
} as const satisfies Record<keyof TranscriptRow, true>;

export function toBigInt(value: number | null): bigint | null {
  return value == null ? null : BigInt(Math.trunc(value));
}

export function interleaveBackfillReady(
  newest: TranscriptRow[],
  oldest: TranscriptRow[],
  limit: number
): TranscriptRow[] {
  const result: TranscriptRow[] = [];
  const seen = new Set<string>();
  let newestIdx = 0;
  let oldestIdx = 0;
  let takeOldest = false;
  while (
    result.length < limit &&
    (newestIdx < newest.length || oldestIdx < oldest.length)
  ) {
    const row = takeOldest ? oldest[oldestIdx++] : newest[newestIdx++];
    takeOldest = !takeOldest;
    if (!row) {
      continue;
    }
    const key = transcriptQueueKey(row.externalSessionId, row.fileKey);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(row);
  }
  return result;
}

export function toFingerprint(row: TranscriptRow): TranscriptFingerprint {
  return {
    externalSessionId: row.externalSessionId,
    fileKey: row.fileKey,
    sourceHarness: row.sourceHarness,
    sourcePath: row.sourcePath,
    sourcePathHash: row.sourcePathHash,
    lastMtimeMs: row.lastMtimeMs == null ? null : Number(row.lastMtimeMs),
    lastSize: row.lastSize == null ? null : Number(row.lastSize),
    syncedByteOffset: Number(row.syncedByteOffset),
    syncedSha256: row.syncedSha256,
    storedEtag: row.storedEtag,
    syncedComputeTargetId: row.syncedComputeTargetId,
    status: asTranscriptSyncStatus(row.status) ?? TranscriptSyncStatus.Idle,
    syncClass:
      asTranscriptSyncClass(row.syncClass) ?? TranscriptSyncClass.Backfill,
    retryCount: row.retryCount,
    missingSourceCount: row.missingSourceCount,
    nextAttemptAt: row.nextAttemptAt,
    lastError: row.lastError,
    laneStalledSince: row.laneStalledSince,
    archiveOwedCause: row.archiveOwedCause ?? null,
    archiveOwedCauseComputeTargetId:
      row.archiveOwedCauseComputeTargetId ?? null,
  };
}
