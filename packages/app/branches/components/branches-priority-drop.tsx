"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { PriorityDropScope } from "@repo/app/shared/components/priority-drop-scope";
import { ArtifactPrioritySurface } from "@repo/app/shared/lib/artifact-priority-ownership";
import type { PriorityDrop } from "@repo/app/shared/lib/priority-group-drop";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { ReactNode } from "react";
import { useBranchesDataSourceOptional } from "../data-source/provider";
import { useUpdateBranchPriority } from "../hooks/use-update-branch-priority";
import { branchBulkRow } from "../lib/branch-bulk-row";
import { BRANCH_PRIORITY_COLUMN_ID } from "../lib/branch-column-view-model";
import type { BranchRow } from "../lib/branch-row";

export function BranchesPriorityDropScope({
  children,
  grouping,
  readOnly,
  rowsMovedBy,
}: Readonly<{
  children: (drop: PriorityDrop<BranchRow> | undefined) => ReactNode;
  grouping: TableGroupingState | undefined;
  readOnly: boolean;
  rowsMovedBy: (row: BranchRow) => readonly BranchRow[];
}>) {
  const source = useBranchesDataSourceOptional();
  return (
    <PriorityDropScope<BranchRow>
      grouping={grouping}
      host={BRANCHES_PRIORITY_DROP_HOST}
      rowsMovedBy={rowsMovedBy}
      writable={!readOnly && Boolean(source?.updatePriority)}
    >
      {children}
    </PriorityDropScope>
  );
}

function useBranchPriorityWrite() {
  return useUpdateBranchPriority(ArtifactStatusEditSurface.InlineCell, {
    suppressDefaultErrorToast: true,
  }).mutateAsync;
}

const BRANCHES_PRIORITY_DROP_HOST = {
  canDragRow: (row: BranchRow) => row.priority !== undefined,
  getArtifactId: (row: BranchRow) => row.artifactId ?? row.id,
  priorityColumnId: BRANCH_PRIORITY_COLUMN_ID,
  surface: ArtifactPrioritySurface.Branch,
  toBulkRow: branchBulkRow,
  useWrite: useBranchPriorityWrite,
};
