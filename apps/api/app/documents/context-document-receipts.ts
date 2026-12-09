import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { TransactionClient } from "@repo/database";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { ContextDocumentWrite } from "./context-document-service";

export async function recordContextDocumentReceipts(
  receipts: OperationReceiptRecorder,
  tx: TransactionClient,
  written: ContextDocumentWrite
): Promise<void> {
  await receipts.record(tx, {
    operationKind: OperationKind.LinkCreate,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: written.documentId,
    linkId: written.linkId,
  });
  await receipts.record(tx, {
    operationKind: OperationKind.Create,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: written.documentId,
    createdArtifactId: written.documentId,
    versionNumber: 1,
  });
}
