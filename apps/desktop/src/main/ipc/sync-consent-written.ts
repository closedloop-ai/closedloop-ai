import { kickTranscriptSweepAfterTierChange } from "../transcript-sync/transcript-sweep-kick.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";

export function afterSyncConsentWritten(input: {
  transcriptSync: TranscriptSyncService | null;
  refreshSyncWriteLanes: () => void;
}): void {
  kickTranscriptSweepAfterTierChange(input.transcriptSync);
  input.refreshSyncWriteLanes();
}
