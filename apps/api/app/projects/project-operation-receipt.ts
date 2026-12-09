import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { FavoriteWrite } from "@/app/artifacts/favorites-service";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export function projectDeleteReceiptWrite(): OperationReceiptWrite {
  return {
    operationKind: OperationKind.ProjectWrite,
    outcome: OperationReceiptOutcome.Committed,
  };
}

export function projectFavoriteReceiptWrite(
  written: FavoriteWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.SettingsWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}
