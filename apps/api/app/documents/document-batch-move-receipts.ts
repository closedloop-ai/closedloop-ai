import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { BatchProjectChange } from "@/lib/artifact-activity-capture";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export function batchMoveReceiptRecorder(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<readonly BatchProjectChange[]> | undefined {
  return receipts.whenRecording<readonly BatchProjectChange[]>(
    async (tx, projectChanges) => {
      for (const change of projectChanges) {
        await receipts.record(tx, {
          operationKind: OperationKind.Move,
          outcome: OperationReceiptOutcome.Committed,
          targetArtifactId: change.artifactId,
          changedFields:
            change.before === change.after
              ? ["sortOrder"]
              : ["projectId", "sortOrder"],
        });
      }
    }
  );
}
