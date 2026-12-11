import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getItemTitle } from "@repo/app/documents/components/table/document-tree";
import type { FilterCategory } from "@repo/app/documents/components/table/filter-category";
import type { RowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import type { useDocumentsViewState } from "@repo/app/documents/hooks/use-documents-view-state";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import {
  type RowDelete,
  runBulkDelete,
} from "@repo/app/documents/lib/table-row-actions";
import {
  bulkDeleteConfirmationCopy,
  reportRowBulkDelete,
} from "@repo/app/shared/bulk-actions/bulk-delete-merge-copy";

export function computeIsSourceEmpty({
  filterCategory,
  isGroupedView,
  groupCount,
  branchItemCount,
  filteredDocumentCount,
}: {
  filterCategory: FilterCategory;
  isGroupedView: boolean;
  groupCount: number;
  branchItemCount: number;
  filteredDocumentCount: number;
}): boolean {
  if (filterCategory === "branches") {
    return branchItemCount === 0;
  }
  if (isGroupedView) {
    return groupCount === 0;
  }
  return filteredDocumentCount === 0;
}

export function canBulkMoveDocumentsSelection(input: {
  canUseDocumentBulkActions: boolean;
  filterCategory: FilterCategory;
  hierarchyPlacementEnabled: boolean;
}): boolean {
  return (
    input.canUseDocumentBulkActions &&
    (input.hierarchyPlacementEnabled ||
      input.filterCategory === "documents" ||
      input.filterCategory === "features" ||
      input.filterCategory === "plans" ||
      input.filterCategory === "all")
  );
}

export function computeDeleteDialogCopy({
  bulkCount,
  deleteTarget,
  config,
}: {
  bulkCount: number;
  deleteTarget: DocumentRowItem | null;
  config: RowTypeConfig | null;
}): { title: string; itemName: string; description: string | undefined } {
  if (bulkCount > 0) {
    return {
      ...bulkDeleteConfirmationCopy(bulkCount),
      description: undefined,
    };
  }
  if (!deleteTarget) {
    return { title: "Document", itemName: "", description: undefined };
  }
  const itemName = getItemTitle(deleteTarget);
  return {
    title: config?.deleteDialogTitle ?? "Document",
    itemName,
    description: config?.deleteDialogDescription?.(itemName) ?? undefined,
  };
}

/** Settle the table's confirmed single or bulk delete through its shared state. */
export async function confirmDocumentsRowDelete({
  actions,
  deleteTarget,
  documents,
  onDelete,
  pendingBulkIds,
}: {
  actions: Pick<
    ReturnType<typeof useDocumentsViewState>["actions"],
    | "markBulkDeletePartiallyFailed"
    | "markBulkDeleteSucceeded"
    | "markDeleteSucceeded"
    | "setDeletePending"
  >;
  deleteTarget: DocumentRowItem | null;
  documents: DocumentRowData[];
  onDelete?: RowDelete;
  pendingBulkIds: Set<string>;
}): Promise<boolean> {
  if (!onDelete) {
    return false;
  }
  actions.setDeletePending(true);
  try {
    if (pendingBulkIds.size > 0) {
      const outcome = await runBulkDelete(pendingBulkIds, documents, onDelete);
      reportRowBulkDelete(outcome);
      if (outcome.failedIds.length > 0) {
        actions.markBulkDeletePartiallyFailed(outcome.failedIds);
        return false;
      }
      actions.markBulkDeleteSucceeded();
      return true;
    }
    if (!(deleteTarget && (await onDelete(deleteTarget)))) {
      return false;
    }
    actions.markDeleteSucceeded(deleteTarget.data.id);
    return true;
  } finally {
    actions.setDeletePending(false);
  }
}

export function toBandCollapsePort(
  isSectionExpanded: (key: string) => boolean,
  toggleSection: (key: string) => void
): {
  isCollapsed: (groupKey: string) => boolean;
  setCollapsed: (groupKey: string, collapsed: boolean) => void;
} {
  return {
    isCollapsed: (groupKey) => !isSectionExpanded(groupKey),
    setCollapsed: (groupKey, collapsed) => {
      if (collapsed === isSectionExpanded(groupKey)) {
        toggleSection(groupKey);
      }
    },
  };
}

export function toRowExpansionPort(
  isTreeGroupExpanded: (key: string) => boolean,
  toggleTreeGroup: (key: string) => void
): {
  isExpanded: (rowId: string) => boolean;
  setExpanded: (rowId: string, expanded: boolean) => void;
} {
  return {
    isExpanded: isTreeGroupExpanded,
    setExpanded: (rowId, expanded) => {
      if (expanded !== isTreeGroupExpanded(rowId)) {
        toggleTreeGroup(rowId);
      }
    },
  };
}

export function isDocumentBulkSelectionEligible(
  selectedIds: ReadonlySet<string>,
  documents: readonly Pick<DocumentRowData, "id">[]
): boolean {
  if (selectedIds.size === 0) {
    return false;
  }
  const documentIds = new Set(documents.map((document) => document.id));
  return [...selectedIds].every((id) => documentIds.has(id));
}
