import { SyncLaneId } from "./sync-burndown-contract.js";

export const CloudReadLaneNotApplicableReason = {
  DisabledByConfig: "disabled_by_config",
} as const;
export type CloudReadLaneNotApplicableReason =
  (typeof CloudReadLaneNotApplicableReason)[keyof typeof CloudReadLaneNotApplicableReason];

export type CloudReadLaneConfig = {
  transcriptSyncEnabled: boolean;
};

export function cloudReadLaneNotApplicableReason(
  lane: SyncLaneId,
  config: CloudReadLaneConfig
): CloudReadLaneNotApplicableReason | null {
  if (lane === SyncLaneId.TranscriptArchive && !config.transcriptSyncEnabled) {
    return CloudReadLaneNotApplicableReason.DisabledByConfig;
  }
  return null;
}
