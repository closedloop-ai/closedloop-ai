import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { Document } from "@repo/api/src/types/document";
import type { RecordCreatedArtifact } from "@/app/documents/document-service";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";

export function importedDocumentReceipt(
  receipts: OperationReceiptRecorder
): RecordCreatedArtifact | undefined {
  return receipts.whenRecording<Document>((tx, created) =>
    receipts.record(tx, {
      operationKind: OperationKind.Create,
      outcome: OperationReceiptOutcome.Committed,
      targetArtifactId: created.id,
      createdArtifactId: created.id,
      versionNumber: 1,
    })
  );
}
