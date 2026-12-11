import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
} from "@repo/api/src/types/data-sync-level";

export function offeredDataSyncLevelsWithRedaction(): readonly DataSyncLevel[] {
  return DATA_SYNC_LEVELS;
}

export function offeredDataSyncLevelsWithoutRedaction(
  currentLevel: DataSyncLevel | null
): readonly DataSyncLevel[] {
  return DATA_SYNC_LEVELS.filter(
    (level) => level !== DataSyncLevel.Redacted || level === currentLevel
  );
}
