import {
  DATA_SYNC_LEVELS,
  DataSyncLevel,
  dataSyncLevelAllowsTranscripts,
} from "@repo/api/src/types/data-sync-level";
import { MetadataContentPolicy } from "@repo/lib/agent-sessions/metadata-preview";
import type { SyncObservabilityTier } from "./contracts.js";

export type DataSyncLevelBooleans = {
  cloudConnectionEnabled: boolean;
  transcriptSyncEnabled: boolean;
  syncObservabilityTier: SyncObservabilityTier;
};

export function dataSyncLevelToBooleans(
  level: DataSyncLevel
): DataSyncLevelBooleans {
  switch (level) {
    case DataSyncLevel.Off:
      return {
        cloudConnectionEnabled: false,
        transcriptSyncEnabled: false,
        syncObservabilityTier: "local",
      };
    case DataSyncLevel.Metadata:
      return {
        cloudConnectionEnabled: true,
        transcriptSyncEnabled: false,
        syncObservabilityTier: "metadata",
      };
    case DataSyncLevel.Redacted:
      return {
        cloudConnectionEnabled: true,
        transcriptSyncEnabled: false,
        syncObservabilityTier: "metadata",
      };
    case DataSyncLevel.Full:
      return {
        cloudConnectionEnabled: true,
        transcriptSyncEnabled: true,
        syncObservabilityTier: "full",
      };
    default:
      return assertNeverLevel(level);
  }
}

export type LegacyDataSyncFlags = {
  cloudConnectionEnabled: boolean;
  transcriptSyncEnabled: boolean;
  syncObservabilityTier: SyncObservabilityTier | null;
};

export function legacyFlagsToDataSyncLevel(
  flags: LegacyDataSyncFlags
): DataSyncLevel {
  if (!flags.cloudConnectionEnabled) {
    return DataSyncLevel.Off;
  }
  if (flags.syncObservabilityTier === "local") {
    return DataSyncLevel.Off;
  }
  if (flags.transcriptSyncEnabled) {
    return DataSyncLevel.Full;
  }
  if (flags.syncObservabilityTier === "full") {
    return DataSyncLevel.Redacted;
  }
  return DataSyncLevel.Metadata;
}

export function syncObservabilityTierToDataSyncLevel(
  tier: SyncObservabilityTier
): DataSyncLevel {
  switch (tier) {
    case "local":
      return DataSyncLevel.Off;
    case "metadata":
      return DataSyncLevel.Metadata;
    case "full":
      return DataSyncLevel.Full;
    default:
      return assertNeverTier(tier);
  }
}

export function normalizeDataSyncLevel(value: unknown): DataSyncLevel {
  if (
    typeof value === "string" &&
    (DATA_SYNC_LEVELS as readonly string[]).includes(value)
  ) {
    return value as DataSyncLevel;
  }
  throw new Error(
    `Invalid data sync level: expected one of ${DATA_SYNC_LEVELS.join(", ")}`
  );
}

export function coercePersistedDataSyncLevel(
  value: unknown,
  liveFlags: LegacyDataSyncFlags
): DataSyncLevel {
  if (
    typeof value === "string" &&
    (DATA_SYNC_LEVELS as readonly string[]).includes(value)
  ) {
    return value as DataSyncLevel;
  }
  return legacyFlagsToDataSyncLevel(liveFlags);
}

export function reconcileDataSyncLevel(
  persisted: DataSyncLevel,
  liveFlags: LegacyDataSyncFlags
): DataSyncLevel {
  const derived = dataSyncLevelToBooleans(persisted);
  if (
    derived.cloudConnectionEnabled === liveFlags.cloudConnectionEnabled &&
    derived.transcriptSyncEnabled === liveFlags.transcriptSyncEnabled
  ) {
    return persisted;
  }
  return legacyFlagsToDataSyncLevel(liveFlags);
}

export function dataSyncLevelToMetadataContentPolicy(
  level: DataSyncLevel
): MetadataContentPolicy {
  return dataSyncLevelAllowsTranscripts(level)
    ? MetadataContentPolicy.Retain
    : MetadataContentPolicy.Omit;
}

function assertNeverLevel(level: never): never {
  throw new Error(`Unhandled data sync level: ${String(level)}`);
}

function assertNeverTier(tier: never): never {
  throw new Error(`Unhandled sync observability tier: ${String(tier)}`);
}
