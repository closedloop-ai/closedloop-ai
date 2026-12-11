"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { useMemo } from "react";
import { useBulkTagFamilyActions } from "../../../tags/components/bulk-tag-action";
import {
  availableTagsByRow,
  selectionTagIds,
} from "../../../tags/lib/selection-tag-ids";

export function useSessionsBulkTagActions(
  rows: readonly SessionTableRow[],
  readOnly = false
) {
  const addTargets = useMemo(
    () =>
      rows.map((row) => ({
        artifactId: row.id,
        canApply: !readOnly && (row.tagPermissions?.canApply ?? false),
        rowId: row.id,
      })),
    [readOnly, rows]
  );
  const removeTargets = useMemo(
    () =>
      rows.map((row) => ({
        artifactId: row.id,
        canApply: !readOnly && (row.tagPermissions?.canApply ?? false),
        rowId: row.id,
      })),
    [readOnly, rows]
  );
  const tagsByRow = useMemo(() => availableTagsByRow(rows), [rows]);
  const actions = useBulkTagFamilyActions({
    addTargets,
    removeTargets,
    removeTagIds: (rowIds) => selectionTagIds(rowIds, tagsByRow),
  });

  return readOnly ? [] : actions;
}
