"use client";

import {
  TableBulkActionUndo,
  type TableBulkCommandDescriptor,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { Layers2Icon } from "lucide-react";

export const MOVE_TO_PROJECT_BULK_ACTION_LABEL = "Move to Project";

export function MoveToProjectBulkActionIcon() {
  return <Layers2Icon className="h-4 w-4" />;
}

/** Command for surfaces that pick a destination in the shared MoveEntityDialog. */
export function moveToProjectBulkCommand<Id extends string>(
  id: Id,
  onSelect: TableBulkCommandDescriptor["onSelect"]
): TableBulkCommandDescriptor & { id: Id } {
  return {
    icon: <MoveToProjectBulkActionIcon />,
    id,
    kind: "command",
    label: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
    onSelect,
    // DOC-36 R12: a move back could undo this path, but it is not implemented.
    undo: TableBulkActionUndo.NotImplemented,
  };
}
