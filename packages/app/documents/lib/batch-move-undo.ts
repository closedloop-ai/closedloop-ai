"use client";

import type { BatchMoveArtifactsResult } from "@repo/api/src/types/artifact";
import { batchMovePriorProjectIdsSchema } from "@repo/api/src/types/batch-move-prior-project-ids";
import { UndoMutationKind } from "@repo/api/src/types/undo-command";
import {
  bulkFieldUndoContext,
  bulkUndoCalls,
} from "../../shared/bulk-actions/bulk-undo";

export function batchMoveUndoCalls(
  receipts: readonly BatchMoveArtifactsResult[],
  targetProjectId: string
) {
  const priorById = new Map<string, string | null>();
  for (const receipt of receipts) {
    if (receipt.priorProjectIds === undefined) {
      return undefined;
    }
    const parsed = batchMovePriorProjectIdsSchema.safeParse(
      receipt.priorProjectIds
    );
    if (!parsed.success) {
      queueMicrotask(() => {
        throw parsed.error;
      });
      return undefined;
    }
    const prior = new Map(
      parsed.data.map((item) => [item.artifactId, item.projectId])
    );
    if (
      prior.size !== parsed.data.length ||
      prior.size !== receipt.movedArtifacts.length
    ) {
      reportInvalidMoveSnapshot();
      return undefined;
    }
    for (const { id } of receipt.movedArtifacts) {
      const projectId = prior.get(id);
      if (projectId === undefined) {
        reportInvalidMoveSnapshot();
        return undefined;
      }
      if (!priorById.has(id) || priorById.get(id) === targetProjectId) {
        priorById.set(id, projectId);
      }
    }
  }
  const context = bulkFieldUndoContext({
    appliedIds: [...priorById.keys()],
    priorById,
    value: targetProjectId,
    transactionIds: [],
  });
  return (
    context && bulkUndoCalls(UndoMutationKind.ArtifactProjectChange, context)
  );
}

function reportInvalidMoveSnapshot(): void {
  queueMicrotask(() => {
    throw new Error("Batch move snapshot does not match its moved records");
  });
}
