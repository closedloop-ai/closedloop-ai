"use client";

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import {
  projectPriorityPrior,
  useProjectSelectionPriority,
} from "@repo/app/projects/hooks/use-project-selection-priority";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { registeredArtifactDescriptors } from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import {
  genericArtifactBulkRow,
  genericBulkPageKinds,
} from "@repo/app/shared/bulk-actions/row-kind";
import { useArtifactBulkActions } from "@repo/app/shared/bulk-actions/use-artifact-bulk-actions";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  TableBulkActionChrome,
  TableBulkActions,
} from "@repo/design-system/components/ui/table-bulk-actions";

export function ProjectSelectionPriorityAction({
  artifactsById,
  onClear,
  onRetain,
  selectedRows,
}: {
  artifactsById: ReadonlyMap<string, DetailedArtifact>;
  onClear: () => void;
  onRetain: (ids: readonly string[]) => void;
  selectedRows: readonly GenericArtifact[];
}) {
  const { requestConfirmation, confirmationDialog } =
    useMixedBulkActionConfirmation();
  const priority = useProjectSelectionPriority();
  const rows = selectedRows.flatMap((row) => {
    const bulkRow = genericArtifactBulkRow(row);
    return bulkRow
      ? [{ ...bulkRow, prior: projectPriorityPrior(artifactsById.get(row.id)) }]
      : [];
  });
  const entries = useArtifactBulkActions({
    rows: rows.length === selectedRows.length ? rows : [],
    host: {
      executors: { [ArtifactBulkAction.ChangePriority]: priority.execute },
      pageKinds: genericBulkPageKinds(),
      canPerform: (action) => action === ArtifactBulkAction.ChangePriority,
    },
  });
  const priorityEntry = entries.find(
    (entry) => entry.id === ArtifactBulkAction.ChangePriority
  );
  if (!priorityEntry) {
    return null;
  }
  const actions = registeredArtifactDescriptors({
    entries: [priorityEntry],
    presentations: {
      [ArtifactBulkAction.ChangePriority]: priority.presentation(priorityEntry),
    },
    favoriteIds: new Set(),
    users: [],
    onCommitted: priority.invalidateCommitted,
    undo: priority.undo,
    onMixedSelection: requestConfirmation,
  });
  return (
    <>
      <TableBulkActions
        actions={actions}
        chrome={TableBulkActionChrome.Rail}
        rowIds={selectedRows.map((row) => row.id)}
        selection={{ clear: onClear, retain: onRetain }}
      />
      {confirmationDialog}
    </>
  );
}
