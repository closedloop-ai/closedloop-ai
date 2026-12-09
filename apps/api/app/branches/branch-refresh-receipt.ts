import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function branchRefreshReceiptWrite(
  branchArtifactId: string
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.UpdateFields,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: branchArtifactId,
  };
}
