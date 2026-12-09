export const TranscriptSyncStatus = {
  Idle: "idle",
  Queued: "queued",
  Uploading: "uploading",
  Failed: "failed",
  Dead: "dead",
} as const;
export type TranscriptSyncStatus =
  (typeof TranscriptSyncStatus)[keyof typeof TranscriptSyncStatus];

export const TranscriptSyncClass = {
  Live: "live",
  Backfill: "backfill",
} as const;
export type TranscriptSyncClass =
  (typeof TranscriptSyncClass)[keyof typeof TranscriptSyncClass];

const TRANSCRIPT_SYNC_STATUS_VALUES = new Set<string>(
  Object.values(TranscriptSyncStatus)
);
const TRANSCRIPT_SYNC_CLASS_VALUES = new Set<string>(
  Object.values(TranscriptSyncClass)
);

export function asTranscriptSyncStatus(
  value: string
): TranscriptSyncStatus | null {
  return TRANSCRIPT_SYNC_STATUS_VALUES.has(value)
    ? (value as TranscriptSyncStatus)
    : null;
}

export function asTranscriptSyncClass(
  value: string
): TranscriptSyncClass | null {
  return TRANSCRIPT_SYNC_CLASS_VALUES.has(value)
    ? (value as TranscriptSyncClass)
    : null;
}

export type TranscriptSyncStatusCounts = Record<TranscriptSyncStatus, number>;

export const TranscriptEgressGate = {
  Allowed: "allowed",
  Denied: "denied",
} as const;
export type TranscriptEgressGate =
  (typeof TranscriptEgressGate)[keyof typeof TranscriptEgressGate];

export type TranscriptSyncStatusSnapshot = {
  enabled: boolean;
  online: boolean;
  tierGate: TranscriptEgressGate;
  storeReady: boolean;
  computeTargetId: string | null;
  statusCounts: TranscriptSyncStatusCounts;
};

export function emptyTranscriptStatusCounts(): TranscriptSyncStatusCounts {
  const counts = {} as TranscriptSyncStatusCounts;
  for (const status of Object.values(TranscriptSyncStatus)) {
    counts[status] = 0;
  }
  return counts;
}
