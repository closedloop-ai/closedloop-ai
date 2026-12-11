import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function branchDeleteReceiptWrite(written: {
  artifactId: string;
}): OperationReceiptWrite {
  return {
    operationKind: OperationKind.Delete,
    outcome: OperationReceiptOutcome.Committed,
    targetArtifactId: written.artifactId,
  };
}
