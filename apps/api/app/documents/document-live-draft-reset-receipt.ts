import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { LiveDraftResetResult } from "./live-draft-service";

export function liveDraftResetReceiptWrite(
  documentId: string,
  result: LiveDraftResetResult
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.LiveDraftReset,
    outcome: result.reset.applied
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: documentId,
    versionNumber: result.version,
  };
}
