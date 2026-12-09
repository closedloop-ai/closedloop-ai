import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { dataSyncLevelToBooleans } from "../../shared/data-sync-level.js";
import {
  type TranscriptByteInventory,
  type TranscriptEligibleFile,
  TranscriptInventoryCompleteness,
} from "./transcript-byte-inventory-types.js";

export const UploadTotalUnavailableReason = {
  IncompleteInventory: "incomplete-inventory",
} as const;
export type UploadTotalUnavailableReason =
  (typeof UploadTotalUnavailableReason)[keyof typeof UploadTotalUnavailableReason];

export const UploadProjectionKind = {
  Measured: "measured",
  NotApplicable: "not-applicable",
  Unknown: "unknown",
} as const;
export type UploadProjectionKind =
  (typeof UploadProjectionKind)[keyof typeof UploadProjectionKind];

export type UploadBytesProjection =
  | {
      kind: typeof UploadProjectionKind.Measured;
      totalBytes: number;
      eligibleFiles: readonly TranscriptEligibleFile[];
    }
  | { kind: typeof UploadProjectionKind.NotApplicable }
  | {
      kind: typeof UploadProjectionKind.Unknown;
      reason: UploadTotalUnavailableReason;
    };

export function projectUploadBytes(
  inventory: TranscriptByteInventory,
  level: DataSyncLevel
): UploadBytesProjection {
  if (
    inventory.uploadCompleteness !== TranscriptInventoryCompleteness.Complete
  ) {
    return {
      kind: UploadProjectionKind.Unknown,
      reason: UploadTotalUnavailableReason.IncompleteInventory,
    };
  }
  if (!dataSyncLevelToBooleans(level).transcriptSyncEnabled) {
    return { kind: UploadProjectionKind.NotApplicable };
  }
  return {
    kind: UploadProjectionKind.Measured,
    totalBytes: inventory.attributableRawBytes,
    eligibleFiles: inventory.eligibleFiles,
  };
}
