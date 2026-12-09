import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { UpsertSessionSliceResult } from "@/app/agent-sessions/service/session-slice-result";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function sessionSyncReceiptWrite(
  written: UpsertSessionSliceResult
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.DesktopSync,
    outcome: written.persisted
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}
