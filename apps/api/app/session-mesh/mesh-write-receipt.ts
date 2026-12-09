import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { SessionMeshWrite } from "./service";

export function sessionMeshReceiptWrite(
  written: SessionMeshWrite
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.SessionMeshWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
  };
}

export function recordSessionMeshWrite(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<SessionMeshWrite> | undefined {
  return receipts.whenRecording((tx, written: SessionMeshWrite) =>
    receipts.record(tx, sessionMeshReceiptWrite(written))
  );
}
