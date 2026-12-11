import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { dataSyncLevelToBooleans } from "../../shared/data-sync-level.js";

export type ApplyDataSyncLevelDeps = {
  isGoldenMode: () => boolean;
  isShuttingDown: () => boolean;
  hasTranscriptSyncLane: () => boolean;
  startTranscriptSyncLane: () => void;
  setDataSyncLevel: (level: DataSyncLevel) => void;
  setPersistedCloudConnectionEnabled: (enabled: boolean) => void;
  setCloudConnectionEnabled: (enabled: boolean) => void;
  onLevelRecorded: () => void;
};

export function applyDataSyncLevel(
  level: DataSyncLevel,
  deps: ApplyDataSyncLevelDeps
): void {
  const derived = dataSyncLevelToBooleans(level);
  deps.setDataSyncLevel(level);
  deps.onLevelRecorded();
  if (deps.isGoldenMode() && derived.cloudConnectionEnabled) {
    deps.setPersistedCloudConnectionEnabled(false);
  }
  deps.setCloudConnectionEnabled(derived.cloudConnectionEnabled);
  reconcileTranscriptSyncLane(derived.transcriptSyncEnabled, deps);
}

function reconcileTranscriptSyncLane(
  transcriptSyncEnabled: boolean,
  deps: ApplyDataSyncLevelDeps
): void {
  const laneUnavailable =
    !transcriptSyncEnabled || deps.isGoldenMode() || deps.isShuttingDown();
  if (laneUnavailable || deps.hasTranscriptSyncLane()) {
    return;
  }
  deps.startTranscriptSyncLane();
}
