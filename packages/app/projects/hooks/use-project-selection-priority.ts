"use client";

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { useBulkPriorityAction } from "@repo/app/documents/components/table/bulk-priority-picker";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import { executeProjectSelectionPriority } from "@repo/app/projects/components/project-selection-priority";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import { useRunBulkUndo } from "@repo/app/shared/bulk-actions/bulk-undo";
import { registeredUndoSupport } from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import type {
  ArtifactBulkActionEntry,
  ArtifactBulkExecutor,
} from "@repo/app/shared/bulk-actions/registry";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import { useQueryClient } from "@tanstack/react-query";

export function useProjectSelectionPriority() {
  const apiClient = useApiClientOptional();
  const queryClient = useQueryClient();
  const runUndo = useRunBulkUndo();
  const priority = useBulkPriorityAction();
  const execute: ArtifactBulkExecutor = (applicableRows, value) => {
    if (!apiClient) {
      throw new Error("Bulk priority API is unavailable");
    }
    return executeProjectSelectionPriority(applicableRows, value, apiClient);
  };
  const invalidateCommitted = (committedIds: readonly string[]) =>
    invalidateForBulkArtifactMutation(
      queryClient,
      bulkReceiptFromCommittedIds(committedIds)
    );
  return {
    execute,
    invalidateCommitted,
    presentation: (
      entry: ArtifactBulkActionEntry | undefined
    ): TableBulkActionDescriptor | undefined =>
      entry && {
        ...priority,
        undo: registeredUndoSupport(entry, ArtifactBulkAction.ChangePriority),
      },
    undo: {
      run: runUndo,
      refresh: (undoneIds: readonly string[]) =>
        invalidateForBulkArtifactMutation(
          queryClient,
          bulkReceiptFromCommittedIds(undoneIds),
          { allLinkViews: true }
        ),
    },
  };
}

export function projectPriorityPrior(artifact: DetailedArtifact | undefined) {
  return artifact
    ? { [ArtifactBulkAction.ChangePriority]: artifact.priority ?? null }
    : {};
}
