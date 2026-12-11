import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export type OrganizationWriteOutcome = { changed: boolean };

export function organizationWriteReceipt(
  written: OrganizationWriteOutcome
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.OrganizationWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}

export async function recordNoOpUnlessRecorded(
  receipts: OperationReceiptRecorder
): Promise<void> {
  if (receipts.receipt) {
    return;
  }
  await receipts.recordStandalone(organizationWriteReceipt({ changed: false }));
}

export function recordOrganizationWrite(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<OrganizationWriteOutcome> | undefined {
  return receipts.whenRecording<OrganizationWriteOutcome>((tx, written) =>
    receipts.record(tx, organizationWriteReceipt(written))
  );
}
