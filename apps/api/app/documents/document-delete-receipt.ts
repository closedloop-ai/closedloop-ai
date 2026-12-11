import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export function documentDeleteReceiptWrite(
  documentId: string
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.Delete,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: documentId,
  };
}

export function batchDeleteReceiptRecorder(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<{ deletedIds: readonly string[] }> | undefined {
  return receipts.whenRecording<{ deletedIds: readonly string[] }>(
    async (tx, { deletedIds }) => {
      for (const documentId of deletedIds) {
        await receipts.record(tx, documentDeleteReceiptWrite(documentId));
      }
    }
  );
}
