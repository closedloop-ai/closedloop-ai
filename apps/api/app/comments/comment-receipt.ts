import {
  type OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { CommentWritten } from "./service/comment-command-pipeline";

export function commentReceiptWrite(
  operationKind: OperationKind,
  written: CommentWritten
): OperationReceiptWrite {
  return {
    operationKind,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: written.target.artifactId,
    ...(written.commentId ? { commentId: written.commentId } : {}),
  };
}

export function recordCommentReceipt(
  receipts: OperationReceiptRecorder,
  operationKind: OperationKind
): RecordWriteInTransaction<CommentWritten> | undefined {
  return receipts.whenRecording<CommentWritten>((tx, written) =>
    receipts.record(tx, commentReceiptWrite(operationKind, written))
  );
}
