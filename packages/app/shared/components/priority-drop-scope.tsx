"use client";

import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  type ArtifactPrioritySurface,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  createPriorityDrop,
  type PriorityDrop,
  type PriorityGroupLevel,
  type PriorityRow,
  priorityAllowsUnset,
  priorityGroupLevel,
} from "@repo/app/shared/lib/priority-group-drop";
import { toastMutationError } from "@repo/app/shared/query/query-client";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { QueryClientContext } from "@tanstack/react-query";
import { type ReactNode, useContext } from "react";
import type { ArtifactPriorityMutationVariables } from "../hooks/use-artifact-priority-mutation";

type PriorityDropHost<T> = {
  canDragRow: (row: T) => boolean;
  getArtifactId: (row: T) => string;
  priorityColumnId: string;
  surface: ArtifactPrioritySurface;
  toBulkRow: (row: T) => ArtifactBulkRow;
  useWrite: () => (
    variables: ArtifactPriorityMutationVariables
  ) => Promise<unknown>;
};

export function PriorityDropScope<T extends PriorityRow>({
  children,
  grouping,
  host,
  rowsMovedBy,
  writable,
}: Readonly<{
  children: (drop: PriorityDrop<T> | undefined) => ReactNode;
  grouping: TableGroupingState | undefined;
  host: PriorityDropHost<T>;
  rowsMovedBy: (row: T) => readonly T[];
  writable: boolean;
}>) {
  const hasQueryClient = useContext(QueryClientContext) !== undefined;
  const level = grouping
    ? priorityGroupLevel(grouping, host.priorityColumnId)
    : undefined;
  if (!(level && writable && hasQueryClient)) {
    return <>{children(undefined)}</>;
  }
  return (
    <WritablePriorityDrop host={host} level={level} rowsMovedBy={rowsMovedBy}>
      {children}
    </WritablePriorityDrop>
  );
}

function WritablePriorityDrop<T extends PriorityRow>({
  children,
  host,
  level,
  rowsMovedBy,
}: Readonly<{
  children: (drop: PriorityDrop<T>) => ReactNode;
  host: PriorityDropHost<T>;
  level: PriorityGroupLevel;
  rowsMovedBy: (row: T) => readonly T[];
}>) {
  const write = host.useWrite();
  const mixed = useMixedBulkActionConfirmation();
  return (
    <>
      {mixed.confirmationDialog}
      {children(
        createPriorityDrop<T>({
          mixedSelection: {
            confirm: mixed.requestConfirmation,
            toBulkRow: host.toBulkRow,
          },
          allowsUnset: priorityAllowsUnset(
            ARTIFACT_PRIORITY_SUPPORT[host.surface]
          ),
          canDragRow: host.canDragRow,
          getArtifactId: host.getArtifactId,
          level,
          rowsMovedBy,
          onFailure: (error) => toastMutationError(error),
          write,
        })
      )}
    </>
  );
}
