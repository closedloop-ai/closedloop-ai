"use client";

import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { useBulkTagFamilyActions } from "@repo/app/tags/components/bulk-tag-action";
import { selectionTagIds } from "@repo/app/tags/lib/selection-tag-ids";
import type { CountNoun } from "@repo/design-system/lib/count-noun";

export function useDocumentBulkTagActions(
  selectedRows: readonly Pick<DocumentRowData, "id" | "tags">[],
  rowIds: readonly string[],
  noun?: CountNoun
) {
  const targets = rowIds.map((id) => ({
    artifactId: id,
    rowId: id,
    canApply: true,
  }));
  return useBulkTagFamilyActions({
    addTargets: targets,
    removeTargets: targets,
    removeTagIds: selectionTagIds(
      rowIds,
      new Map(selectedRows.map((row) => [row.id, row.tags]))
    ),
    noun,
  });
}
