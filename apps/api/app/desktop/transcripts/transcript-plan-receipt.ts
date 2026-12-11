import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { TranscriptSyncPlanResponse } from "@repo/api/src/types/desktop-transcripts";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function transcriptPlanReceiptWrite(
  plan: TranscriptSyncPlanResponse
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.DesktopSync,
    outcome:
      plan.mode === "noop"
        ? OperationReceiptOutcome.NoOp
        : OperationReceiptOutcome.Committed,
  };
}
