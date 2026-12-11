import { kickTranscriptSweepAfterTierChange } from "../transcript-sync/transcript-sweep-kick.js";
import type { TranscriptSyncService } from "../transcript-sync/transcript-sync-service.js";
import type { AuthSessionLaneKicks } from "./auth-session-lane-recovery.js";

export type SyncLaneKickTargets = {
  agentSessionSync: {
    noteLaneRecoverySignal: () => void;
    noteCredentialsRefreshed: () => void;
  };
  getTranscriptSync: () => TranscriptSyncService | null;
};

export function createAuthSessionLaneKicks(
  targets: SyncLaneKickTargets
): AuthSessionLaneKicks {
  return {
    noteLaneRecoverySignal: () => {
      targets.agentSessionSync.noteLaneRecoverySignal();
      kickTranscriptSweepAfterTierChange(targets.getTranscriptSync());
    },
    noteCredentialsRefreshed: () =>
      targets.agentSessionSync.noteCredentialsRefreshed(),
  };
}
