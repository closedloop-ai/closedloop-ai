import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";

export type TranscriptSkipWrite = { skipped: boolean };

export function transcriptSkipReceiptWrite(
  written: TranscriptSkipWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.DesktopSync,
    outcome: written.skipped
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}
