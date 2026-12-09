import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export type DocumentRatingWrite = { changed: boolean };

export function documentRatingReceiptWrite(
  documentId: string,
  written: DocumentRatingWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.Rate,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: documentId,
  };
}
