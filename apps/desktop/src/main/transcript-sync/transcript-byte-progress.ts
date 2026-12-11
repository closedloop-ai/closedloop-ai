/**
 * @file transcript-byte-progress.ts
 * @description ISS-8506 - move progress against a byte inventory without ever
 * letting the bar lie.
 *
 * TWO LANES, TWO POLICIES, and the difference is not inconsistency:
 *
 *  - **Parse** compares raw bytes to raw bytes. Numerator and denominator come
 *    out of the same enumeration in the same unit, so a numerator that outruns
 *    its total is genuinely impossible and means the producer is wrong. It is
 *    REJECTED to indeterminate, following the ruling recorded in
 *    `maintenance-progress-state.ts`: clamping `101/100` to `100/100`
 *    manufactures exactly the false completion the state exists to prevent.
 *  - **Upload** compares the server's acked cursor over the REDACTED object to
 *    the raw on-disk size. Those differ by construction, so an over-total ratio
 *    is expected noise rather than corruption. It is CLAMPED for display. The
 *    inventory is never invalidated by it - rejecting a legitimately completing
 *    upload would manufacture a false failure, which is the same defect wearing
 *    the other mask.
 *
 * Clamping is not a licence to launder bad input. A row whose cursor is
 * negative, fractional or past the safe-integer range is DROPPED and counted,
 * never summed: that is a corrupt record, not redaction noise.
 *
 * MONOTONICITY. The acceptance criterion is "monotonic within one inventory
 * revision and never exceeding their applicable totals", and both halves hold:
 *
 *  - A stale revision no-ops entirely (`collector-manager-pass-scan.ts`'s
 *    `isImportActive` generation guard), so a superseded sweep cannot write.
 *  - Each lane keeps a HIGH-WATER mark scoped to the revision. Rejection
 *    withdraws the stated number without lowering the mark, so the sequence
 *    100 -> indeterminate -> 50 reports 100, never 50. Without the mark,
 *    "withdraw then re-state lower" is a decrease wearing a disguise.
 *  - A new revision resets the mark, which is what "within one revision" means.
 */

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { isCountablePopulation } from "../../shared/maintenance-progress-contract.js";
import {
  type TranscriptByteInventory,
  TranscriptInventoryCompleteness,
} from "./transcript-byte-inventory-types.js";
import {
  transcriptCursorMatchesComputeTarget,
  transcriptQueueKey,
} from "./transcript-sync-types.js";
import {
  projectUploadBytes,
  UploadProjectionKind,
} from "./transcript-upload-projection.js";

export const ByteProgressKind = {
  Measured: "measured",
  Empty: "empty",
  Indeterminate: "indeterminate",
  NotApplicable: "not-applicable",
} as const;
export type ByteProgressKind =
  (typeof ByteProgressKind)[keyof typeof ByteProgressKind];

export type ParseProgressState =
  | {
      kind: typeof ByteProgressKind.Measured;
      processedBytes: number;
      totalBytes: number;
      ratio: number;
    }
  | { kind: typeof ByteProgressKind.Empty }
  | { kind: typeof ByteProgressKind.Indeterminate };

export type TranscriptUploadCursor = {
  externalSessionId: string;
  fileKey: string;
  syncedByteOffset: number;
  caughtUp: boolean;
  syncedComputeTargetId: string | null;
};

export type UploadProgressState =
  | {
      kind: typeof ByteProgressKind.Measured;
      sentBytes: number;
      totalBytes: number;
      ratio: number;
      complete: boolean;
    }
  | { kind: typeof ByteProgressKind.Empty }
  | {
      kind: typeof ByteProgressKind.Indeterminate;
      droppedRows?: number;
    }
  | { kind: typeof ByteProgressKind.NotApplicable };

export type ParseProgressFold = {
  report: (revision: number, processedBytes: number) => ParseProgressState;
  current: () => ParseProgressState;
};

export type UploadProgressFold = {
  report: (
    revision: number,
    cursors: readonly TranscriptUploadCursor[]
  ) => UploadProgressState;
  current: () => UploadProgressState;
};

export function createParseProgress(
  inventory: TranscriptByteInventory
): ParseProgressFold {
  const usable = canStateParseTotal(inventory);
  const totalBytes = inventory.eligibleParseBytes;
  let highWaterBytes = 0;
  let state: ParseProgressState = initialParseState(usable, totalBytes);

  const report = (revision: number, processedBytes: number) => {
    if (revision !== inventory.inventoryRevision || !usable) {
      return state;
    }
    if (totalBytes === 0) {
      if (processedBytes !== 0) {
        state = { kind: ByteProgressKind.Indeterminate };
      }
      return state;
    }
    if (!isCountablePopulation(processedBytes, totalBytes)) {
      state = { kind: ByteProgressKind.Indeterminate };
      return state;
    }
    highWaterBytes = Math.max(highWaterBytes, processedBytes);
    state = {
      kind: ByteProgressKind.Measured,
      processedBytes: highWaterBytes,
      totalBytes,
      ratio: highWaterBytes / totalBytes,
    };
    return state;
  };

  return { report, current: () => state };
}

export function summarizeUploadProgress(
  inventory: TranscriptByteInventory,
  cursors: readonly TranscriptUploadCursor[],
  level: DataSyncLevel,
  computeTargetId: string
): UploadProgressState {
  const projection = projectUploadBytes(inventory, level);
  if (projection.kind === UploadProjectionKind.NotApplicable) {
    return { kind: ByteProgressKind.NotApplicable };
  }
  if (projection.kind === UploadProjectionKind.Unknown) {
    return { kind: ByteProgressKind.Indeterminate };
  }
  if (projection.eligibleFiles.length === 0 || projection.totalBytes === 0) {
    return { kind: ByteProgressKind.Empty };
  }

  const eligibleKeys = new Set(
    projection.eligibleFiles.map((file) =>
      transcriptQueueKey(file.externalSessionId, file.fileKey)
    )
  );
  const caughtUpKeys = new Set<string>();
  let sentBytes = 0;
  let droppedRows = 0;
  for (const cursor of cursors) {
    const key = transcriptQueueKey(cursor.externalSessionId, cursor.fileKey);
    if (!eligibleKeys.has(key)) {
      continue;
    }
    if (
      !transcriptCursorMatchesComputeTarget(
        cursor.syncedComputeTargetId,
        computeTargetId
      )
    ) {
      continue;
    }
    if (!isUsableCursor(cursor.syncedByteOffset)) {
      droppedRows += 1;
      continue;
    }
    sentBytes += cursor.syncedByteOffset;
    if (cursor.caughtUp) {
      caughtUpKeys.add(key);
    }
  }

  if (droppedRows > 0) {
    return { kind: ByteProgressKind.Indeterminate, droppedRows };
  }

  const complete = caughtUpKeys.size === eligibleKeys.size;
  const ratio = complete
    ? 1
    : Math.min(1, Math.max(0, sentBytes / projection.totalBytes));
  const renderableSentBytes = complete
    ? projection.totalBytes
    : Math.min(projection.totalBytes, Math.max(0, sentBytes));
  return {
    kind: ByteProgressKind.Measured,
    sentBytes: renderableSentBytes,
    totalBytes: projection.totalBytes,
    ratio,
    complete,
  };
}

export function createUploadProgress(
  inventory: TranscriptByteInventory,
  level: DataSyncLevel,
  computeTargetId: string
): UploadProgressFold {
  let highWaterSentBytes = 0;
  let everComplete = false;
  let state: UploadProgressState = summarizeUploadProgress(
    inventory,
    [],
    level,
    computeTargetId
  );

  const report = (
    revision: number,
    cursors: readonly TranscriptUploadCursor[]
  ) => {
    if (revision !== inventory.inventoryRevision) {
      return state;
    }
    const next = summarizeUploadProgress(
      inventory,
      cursors,
      level,
      computeTargetId
    );
    if (next.kind !== ByteProgressKind.Measured) {
      state = next;
      return state;
    }
    highWaterSentBytes = Math.max(highWaterSentBytes, next.sentBytes);
    everComplete = everComplete || next.complete;
    state = {
      ...next,
      sentBytes: everComplete ? next.totalBytes : highWaterSentBytes,
      complete: everComplete,
      ratio: everComplete
        ? 1
        : Math.min(1, Math.max(0, highWaterSentBytes / next.totalBytes)),
    };
    return state;
  };

  return { report, current: () => state };
}

function isUsableCursor(syncedByteOffset: number): boolean {
  return Number.isSafeInteger(syncedByteOffset) && syncedByteOffset >= 0;
}

function initialParseState(
  usable: boolean,
  totalBytes: number
): ParseProgressState {
  if (!usable) {
    return { kind: ByteProgressKind.Indeterminate };
  }
  if (totalBytes === 0) {
    return { kind: ByteProgressKind.Empty };
  }
  return {
    kind: ByteProgressKind.Measured,
    processedBytes: 0,
    totalBytes,
    ratio: 0,
  };
}

export function canStateParseTotal(
  inventory: TranscriptByteInventory
): boolean {
  if (
    inventory.parseCompleteness === TranscriptInventoryCompleteness.Complete
  ) {
    return true;
  }
  return (
    inventory.parseCompleteness === TranscriptInventoryCompleteness.Partial &&
    inventory.eligibleParseBytes > 0
  );
}
