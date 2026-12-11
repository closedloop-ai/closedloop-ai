import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import { customFieldChanges } from "@/lib/operation-receipts/changed-fields";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export function customFieldValueReceiptWrite(
  artifactId: string,
  fieldId: string,
  changed: boolean
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.UpdateFields,
    outcome: changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: artifactId,
    changedFields: changed ? customFieldChanges([fieldId]) : [],
  };
}

export function recordCustomFieldValueWrite(
  receipts: OperationReceiptRecorder,
  artifactId: string,
  fieldId: string
): RecordWriteInTransaction<{ changed: boolean }> | undefined {
  return receipts.whenRecording<{ changed: boolean }>((tx, { changed }) =>
    receipts.record(
      tx,
      customFieldValueReceiptWrite(artifactId, fieldId, changed)
    )
  );
}
