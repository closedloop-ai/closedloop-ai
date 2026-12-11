import {
  type ChunkGatingDecision,
  type ChunkGatingInput,
  resolveChunkGating,
} from "./chunk-revision-gating";
import { MONITORED_ACTIVITY_HOLD_CEILING_MS } from "./monitored-activity-hold-ceiling";
import { PendingChunkAckContract } from "./pending-chunk-ack-contract";

export const SEQUENCE_ASSEMBLING_HOLD_CEILING_MS =
  MONITORED_ACTIVITY_HOLD_CEILING_MS;

export type SequenceAssemblingHoldRow = Readonly<{
  lastSyncedAt: Date;
  pendingChunkAckContract: string | null;
}>;

export const FREED_PENDING_CHUNK_MARKER = {
  pendingChunkRevision: null,
  pendingChunkTotal: null,
  pendingChunkReceived: null,
} as const;

export function resolveChunkGatingUnderHoldCeiling(
  chunkInput: ChunkGatingInput,
  hold: Readonly<{
    holdable: boolean;
    receivedAt: Date;
    row: SequenceAssemblingHoldRow | null;
  }>
): { decision: ChunkGatingDecision; holdExpired: boolean } {
  const decision = resolveChunkGating(chunkInput);
  if (
    !(
      decision.revisionlessMidSequence &&
      hold.holdable &&
      hold.row &&
      isSequenceAssemblingHoldExpired(hold.row, hold.receivedAt)
    )
  ) {
    return { decision, holdExpired: false };
  }
  const released = resolveChunkGating({
    ...chunkInput,
    existingPendingRevision: null,
    existingPendingTotal: null,
    existingPendingReceived: null,
  });
  return {
    decision: {
      ...released,
      pendingChunkPatch: {
        ...released.pendingChunkPatch,
        ...FREED_PENDING_CHUNK_MARKER,
        dataRevisionDiverged: true,
      },
    },
    holdExpired: true,
  };
}

export function isSequenceAssemblingHoldExpired(
  row: SequenceAssemblingHoldRow,
  receivedAt: Date
): boolean {
  if (row.pendingChunkAckContract !== PendingChunkAckContract.RowLevel) {
    return false;
  }
  return (
    receivedAt.getTime() - row.lastSyncedAt.getTime() >=
    SEQUENCE_ASSEMBLING_HOLD_CEILING_MS
  );
}
