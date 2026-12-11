import type { PendingChunkPatch } from "./chunk-revision-gating";

export const PendingChunkAckContract = {
  RowLevel: "row_level",
  WholeBatch: "whole_batch",
} as const;
export type PendingChunkAckContract =
  (typeof PendingChunkAckContract)[keyof typeof PendingChunkAckContract];

export type PendingChunkAckContractPatch = {
  pendingChunkAckContract?: PendingChunkAckContract | null;
};

export function resolvePendingChunkAckContractPatch(
  pendingChunkPatch: PendingChunkPatch,
  rowLevelAck: boolean
): PendingChunkAckContractPatch {
  if (!("pendingChunkRevision" in pendingChunkPatch)) {
    return {};
  }
  if (pendingChunkPatch.pendingChunkRevision == null) {
    return { pendingChunkAckContract: null };
  }
  return {
    pendingChunkAckContract: rowLevelAck
      ? PendingChunkAckContract.RowLevel
      : PendingChunkAckContract.WholeBatch,
  };
}
