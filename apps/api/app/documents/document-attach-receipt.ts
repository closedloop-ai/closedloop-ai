import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function documentAttachReceiptWrite(
  documentId: string
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.Attach,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: documentId,
  };
}
