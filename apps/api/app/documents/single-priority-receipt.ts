import { updateFieldsReceiptWrite } from "@/app/documents/document-update-receipt";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export function singlePriorityReceiptRecorder(
  receipts: OperationReceiptRecorder,
  artifactId: string
): RecordWriteInTransaction<{ changed: boolean }> | undefined {
  return receipts.whenRecording<{ changed: boolean }>((tx, written) =>
    receipts.record(tx, singlePriorityReceiptWrite(artifactId, written))
  );
}

function singlePriorityReceiptWrite(
  artifactId: string,
  written: { changed: boolean }
): OperationReceiptWrite {
  return updateFieldsReceiptWrite(
    artifactId,
    written.changed ? ["priority"] : []
  );
}
