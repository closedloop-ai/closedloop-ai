"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { IssueStatus } from "@repo/api/src/types/document";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { rowContextMenuContent } from "@repo/app/shared/components/row-context-menu-items";
import {
  copyLinksMenuItem,
  deleteSelectionMenuItem,
  selectionRowContextMenu,
} from "@repo/app/shared/components/selection-row-context-menu";
import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import {
  type TableBulkSelectionControls,
  useTableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { ReactNode } from "react";
import { type DocumentRowItem, useDocumentRowHref } from "./document-row";
import {
  DocumentRowLinkMenuItems,
  type DocumentRowMenuActions,
  documentRowMenuContent,
  issueRowMenuActions,
} from "./document-row-actions";
import type { RowEditHandlers } from "./row-edit-context";

/** My Tasks and the legacy table route menu actions through the current row selection. */
export function useDocumentsContextRowMenu({
  bulkDelete,
  controls,
  onRequestSubIssue,
  onUpdateStatus,
  paintedItems,
  renderSelectionComplete,
  rowActions,
  selectedIds,
}: {
  bulkDelete?: () => void;
  controls: TableBulkSelectionControls;
  onRequestSubIssue?: (parent: DocumentRowData) => void;
  onUpdateStatus?: RowEditHandlers["onUpdateStatus"];
  paintedItems: readonly DocumentRowItem[];
  renderSelectionComplete?: (
    rows: readonly DocumentRowItem[],
    selection: TableBulkSelectionControls
  ) => ReactNode;
  rowActions: (row: DocumentRowItem) => DocumentRowMenuActions;
  selectedIds: ReadonlySet<string>;
}): RowContextMenuRenderer<DocumentRowItem> {
  const selection = useTableBulkSelectionControls([...selectedIds], controls);
  // Each row's href is resolved here, as every `DocumentRow` already does, so
  // a row without one adds no link group and an unlinked selection no Copy
  // links: an empty group never adds a separator or opens an empty menu.
  const resolveRowHref = useDocumentRowHref();
  const webUrl = useWebUrl();
  const hrefOf = (item: DocumentRowItem) => resolveRowHref(item) ?? undefined;
  const selectedRows = paintedItems.flatMap((item) =>
    selectedIds.has(item.data.id) ? [{ id: item.data.id, item }] : []
  );
  const renderSingle = ({ item }: { item: DocumentRowItem }) => {
    const href = hrefOf(item);
    return documentRowMenuContent(item, {
      ...rowActions(item),
      ...issueRowMenuActions(item, {
        addSubIssue: onRequestSubIssue,
        markComplete: onUpdateStatus
          ? (issueId) =>
              onUpdateStatus(
                issueId,
                IssueStatus.Done,
                ArtifactStatusEditSurface.RowAction
              )
          : undefined,
      }),
      linkItems: href
        ? [<DocumentRowLinkMenuItems href={href} key="links" />]
        : [],
    });
  };
  return (item, request) =>
    selectionRowContextMenu({
      clear: selection.clear,
      item: { id: item.data.id, item },
      renderBulk: (rows) => {
        const items = rows.map((row) => row.item);
        return rowContextMenuContent([
          {
            key: "complete",
            items: [renderSelectionComplete?.(items, selection)],
          },
          {
            key: "copy",
            items: [copyLinksMenuItem(items.map((row) => webUrl(hrefOf(row))))],
          },
          {
            key: "delete",
            items: [bulkDelete ? deleteSelectionMenuItem(bulkDelete) : null],
          },
        ]);
      },
      renderSingle,
      request,
      selectedRows,
    });
}
