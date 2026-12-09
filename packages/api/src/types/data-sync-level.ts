export const DataSyncLevel = {
  Off: "off",
  Metadata: "metadata",
  Redacted: "redacted",
  Full: "full",
} as const;
export type DataSyncLevel = (typeof DataSyncLevel)[keyof typeof DataSyncLevel];

export const DATA_SYNC_LEVELS: readonly DataSyncLevel[] = [
  DataSyncLevel.Full,
  DataSyncLevel.Redacted,
  DataSyncLevel.Metadata,
  DataSyncLevel.Off,
];

export const RECOMMENDED_DATA_SYNC_LEVEL = DataSyncLevel.Full;

export function isMoreExposedDataSyncLevel(
  next: DataSyncLevel,
  previous: DataSyncLevel
): boolean {
  return DATA_SYNC_LEVELS.indexOf(next) < DATA_SYNC_LEVELS.indexOf(previous);
}

export function dataSyncLevelAllowsTranscripts(level: DataSyncLevel): boolean {
  return level === DataSyncLevel.Full;
}

export function toDataSyncLevel(value: unknown): DataSyncLevel | undefined {
  return DATA_SYNC_LEVELS.find((level) => level === value);
}
