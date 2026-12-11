import type { ArtifactFieldEditField } from "@repo/api/src/types/artifact-field-edit-receipt";
import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import {
  BATCH_ITEM_APPLIED_STATUS,
  type BatchItemResult,
} from "@repo/api/src/types/batch-mutation-result";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

type BatchFieldUpdateWrite = {
  appliedIds: Iterable<string>;
  changedIds: readonly string[];
};

export function batchFieldUpdateReceiptRecorder(
  receipts: OperationReceiptRecorder,
  field:
    | typeof ArtifactFieldEditField.Status
    | typeof ArtifactFieldEditField.Priority
    | typeof ArtifactFieldEditField.AssigneeId
): RecordWriteInTransaction<BatchFieldUpdateWrite> | undefined {
  return receipts.whenRecording<BatchFieldUpdateWrite>(async (tx, written) => {
    const changed = new Set(written.changedIds);
    for (const documentId of written.appliedIds) {
      const moved = changed.has(documentId);
      await receipts.record(tx, {
        operationKind: OperationKind.UpdateFields,
        outcome: moved
          ? OperationReceiptOutcome.Committed
          : OperationReceiptOutcome.NoOp,
        targetArtifactId: documentId,
        changedFields: moved ? [field] : [],
      });
    }
  });
}

export function appliedBatchItemIds(
  resultsById: ReadonlyMap<string, BatchItemResult>
): string[] {
  return [...resultsById.values()]
    .filter((result) => result.status === BATCH_ITEM_APPLIED_STATUS)
    .map((result) => result.id);
}
