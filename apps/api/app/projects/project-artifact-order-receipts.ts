import {
  OperationKind,
  OperationReceiptOutcome,
} from "@repo/api/src/types/attribution-evidence";
import {
  ProjectArtifactPlacementKind,
  type ProjectArtifactPlacementRequest,
  type ProjectArtifactPlacementResponse,
} from "@repo/api/src/types/project-artifact-placement";
import {
  ProjectHierarchyOperation,
  type ProjectHierarchyTransactionRequest,
} from "@repo/api/src/types/project-hierarchy-transaction";
import type { TransactionClient } from "@repo/database";
import type { BulkRankWrite } from "@/app/documents/artifact-bulk-rank-service";
import type { OperationReceiptRecorder } from "@/lib/operation-receipts/operation-receipt-recorder";

export type PlacementWrite = {
  movedArtifactIds: readonly string[];
  requestedArtifactIds: readonly string[];
};

export async function recordBulkRankReceipts(
  tx: TransactionClient,
  receipts: OperationReceiptRecorder,
  written: BulkRankWrite
): Promise<void> {
  for (const ranked of written.rankedArtifacts) {
    await receipts.record(
      tx,
      ranked.sortOrderChanged
        ? {
            operationKind: OperationKind.Move,
            outcome: OperationReceiptOutcome.Committed,
            targetArtifactId: ranked.artifactId,
            changedFields: ["sortOrder"],
          }
        : {
            operationKind: OperationKind.Move,
            outcome: OperationReceiptOutcome.NoOp,
            targetArtifactId: ranked.artifactId,
          }
    );
  }
}

export async function recordPlacementReceipts(
  tx: TransactionClient,
  receipts: OperationReceiptRecorder,
  written: PlacementWrite
): Promise<void> {
  const moved = written.movedArtifactIds.length > 0;
  const targets = moved
    ? written.movedArtifactIds
    : written.requestedArtifactIds;
  for (const artifactId of targets) {
    await receipts.record(tx, {
      operationKind: OperationKind.Move,
      outcome: moved
        ? OperationReceiptOutcome.Committed
        : OperationReceiptOutcome.NoOp,
      targetArtifactId: artifactId,
    });
  }
}

export function placementWrite(
  placed: ProjectArtifactPlacementResponse,
  input: ProjectArtifactPlacementRequest
): PlacementWrite {
  return {
    movedArtifactIds: placed.affectedArtifactIds,
    requestedArtifactIds:
      input.kind === ProjectArtifactPlacementKind.Place
        ? input.sourceArtifactIds
        : [],
  };
}

export function hierarchyPlacementWrite(
  placed: ProjectArtifactPlacementResponse,
  input: ProjectHierarchyTransactionRequest
): PlacementWrite {
  return {
    movedArtifactIds: placed.affectedArtifactIds,
    requestedArtifactIds:
      input.operation === ProjectHierarchyOperation.Move
        ? input.artifactIds
        : [],
  };
}
