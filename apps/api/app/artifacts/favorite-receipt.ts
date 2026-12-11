import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";
import type { OperationReceiptWrite } from "@/lib/operation-receipts/operation-receipt-writer";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import type { FavoriteBatchWrite } from "./favorites-batch-service";
import type { FavoriteWrite } from "./favorites-service";

export function favoriteReceiptWrite(
  artifactId: string,
  written: Pick<FavoriteWrite, "changed">
): OperationReceiptWrite {
  return {
    operationKind: OperationKind.SettingsWrite,
    outcome: written.changed
      ? OperationReceiptOutcome.Committed
      : OperationReceiptOutcome.NoOp,
    targetArtifactId: artifactId,
  };
}

export function favoriteBatchReceiptRecorder(
  receipts: OperationReceiptRecorder
): RecordWriteInTransaction<FavoriteBatchWrite> | undefined {
  return receipts.whenRecording<FavoriteBatchWrite>(async (tx, written) => {
    const changed = new Set(written.changedIds);
    for (const artifactId of written.artifactIds) {
      await receipts.record(
        tx,
        favoriteReceiptWrite(artifactId, { changed: changed.has(artifactId) })
      );
    }
  });
}
