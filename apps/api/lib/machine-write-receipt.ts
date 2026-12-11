import {
  type OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function machineWriteReceipt(
  operationKind: OperationKind,
  changed: boolean,
  changedFields: readonly string[] = []
): OperationReceiptWrite {
  return {
    operationKind,
    outcome: changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    changedFields,
  };
}

export function machineUpdateReceipt(
  operationKind: OperationKind,
  changedFields: readonly string[]
): OperationReceiptWrite {
  return machineWriteReceipt(
    operationKind,
    changedFields.length > 0,
    changedFields
  );
}
