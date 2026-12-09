import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export type OnboardingWrite = { changed: boolean };

export function onboardingReceiptWrite(
  written: OnboardingWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.SettingsWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}

export function recordOnboardingWrite(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<OnboardingWrite> | undefined {
  return receipts.whenRecording<OnboardingWrite>((tx, written) =>
    receipts.record(tx, onboardingReceiptWrite(written))
  );
}
