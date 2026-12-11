"use client";

import { toast } from "@repo/design-system/components/ui/sonner";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { BULK_SELECTION_CHANGED_MESSAGE } from "./bulk-selection-copy";
import type { MixedBulkActionRequest } from "./mixed-action-confirmation";
import type { ArtifactBulkActionPartition } from "./registry";

/** Ask before a mixed action runs and refuse a stale selection. */
export function confirmOrRunBulkAction(
  partition: ArtifactBulkActionPartition | undefined,
  actionLabel: string,
  selection: TableBulkSelectionControls,
  execute: () => Promise<boolean>,
  confirm?: (request: MixedBulkActionRequest) => boolean
): Promise<boolean> | boolean {
  const generation = selection.getGeneration?.();
  const executeCurrent = () => {
    if (selection.getGeneration?.() !== generation) {
      toast.error(BULK_SELECTION_CHANGED_MESSAGE);
      return Promise.resolve(false);
    }
    return execute();
  };
  return partition && partition.inapplicableRows.length > 0
    ? (confirm?.({ ...partition, actionLabel, execute: executeCurrent }) ??
        false)
    : executeCurrent();
}

/** Retain inapplicable and failed rows in the original selection order. */
export function applicableBulkSelection(
  partition: ArtifactBulkActionPartition | undefined,
  selection: TableBulkSelectionControls
): TableBulkSelectionControls {
  if (!partition || partition.inapplicableRows.length === 0) {
    return selection;
  }
  const skipped = partition.inapplicableRows.map((row) => row.id);
  const selectedIds = partition.selectedRows.map((row) => row.id);
  const retain = (rowIds: readonly string[]) => {
    const remaining = new Set([...rowIds, ...skipped]);
    selection.retain(selectedIds.filter((id) => remaining.has(id)));
  };
  return { ...selection, clear: () => retain([]), retain };
}
