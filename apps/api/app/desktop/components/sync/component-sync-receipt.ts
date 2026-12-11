import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function componentSyncReceiptWrite(): OperationReceiptWrite {
  return {
    operationKind: OperationKind.DesktopSync,
    outcome: OperationReceiptOutcome.Committed,
  };
}
