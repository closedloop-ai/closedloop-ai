import { AgentSessionCloudSyncState } from "./agent-session-cloud-sync-state-constants.ts";
import { TranscriptDisposition } from "./transcript-disposition-constants.ts";

export function reconcileCloudSyncState(
  transcriptDisposition: TranscriptDisposition | undefined
): AgentSessionCloudSyncState {
  if (transcriptDisposition === undefined) {
    return AgentSessionCloudSyncState.Synced;
  }
  return isTranscriptBlobBehind(transcriptDisposition)
    ? AgentSessionCloudSyncState.Pending
    : AgentSessionCloudSyncState.Synced;
}

export function isTranscriptBlobBehind(
  transcriptDisposition: TranscriptDisposition
): boolean {
  switch (transcriptDisposition) {
    case TranscriptDisposition.Syncing:
    case TranscriptDisposition.FailedTransient:
      return true;
    case TranscriptDisposition.Synced:
    case TranscriptDisposition.Stale:
    case TranscriptDisposition.FailedPermanent:
    case TranscriptDisposition.NeverExpected:
      return false;
    default: {
      const _exhaustive: never = transcriptDisposition;
      return false;
    }
  }
}
