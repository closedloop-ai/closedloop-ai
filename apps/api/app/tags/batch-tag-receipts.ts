import {
  type OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { RecordBatchTagReceipt } from "./batch-tag-locks";
import {
  type BatchTagSideEffectInput,
  captureBatchTagActivity,
} from "./batch-tag-side-effects";

type BatchTagOperationKind =
  | typeof OperationKind.Tag
  | typeof OperationKind.Untag;

type BatchTagWrite = {
  targetIds: readonly string[];
  changedIds: readonly string[];
};

export function recordBatchTagWrite(
  receipts: OperationReceiptRecorder,
  operationKind: BatchTagOperationKind,
  activity: Omit<BatchTagSideEffectInput, "changedIds">
): RecordBatchTagReceipt {
  const recordReceipts = batchTagReceiptRecorder(receipts, operationKind);
  return async (tx, changedIds, targetIds) => {
    await captureBatchTagActivity(tx, {
      ...activity,
      changedIds: [...changedIds],
    });
    await recordReceipts?.(tx, { targetIds, changedIds });
  };
}

function batchTagReceiptRecorder(
  receipts: OperationReceiptRecorder,
  operationKind: BatchTagOperationKind
): RecordWriteInTransaction<BatchTagWrite> | undefined {
  return receipts.whenRecording<BatchTagWrite>(
    async (tx, { targetIds, changedIds }) => {
      const changed = new Set(changedIds.map((id) => id.toLowerCase()));
      for (const targetArtifactId of targetIds) {
        await receipts.record(tx, {
          operationKind,
          outcome: changed.has(targetArtifactId.toLowerCase())
            ? OperationReceiptOutcome.Committed
            : OperationReceiptOutcome.NoOp,
          targetArtifactId,
        });
      }
    }
  );
}
