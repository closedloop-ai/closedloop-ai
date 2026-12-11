import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export type GridPreferenceWrite = { changed: boolean };

export function gridPreferenceReceiptWrite(
  written: GridPreferenceWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.SettingsWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}

export function recordGridPreferenceWrite(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<GridPreferenceWrite> | undefined {
  return receipts.whenRecording<GridPreferenceWrite>((tx, written) =>
    receipts.record(tx, gridPreferenceReceiptWrite(written))
  );
}
