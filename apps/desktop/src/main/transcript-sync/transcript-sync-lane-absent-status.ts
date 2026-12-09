import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  type TranscriptSyncStatusSnapshot,
} from "../../shared/transcript-sync-status-contract.js";

export function transcriptSyncLaneAbsentStatus(
  computeTargetId: string | null
): TranscriptSyncStatusSnapshot {
  return {
    enabled: false,
    online: false,
    tierGate: TranscriptEgressGate.Denied,
    storeReady: false,
    computeTargetId,
    statusCounts: emptyTranscriptStatusCounts(),
  };
}
