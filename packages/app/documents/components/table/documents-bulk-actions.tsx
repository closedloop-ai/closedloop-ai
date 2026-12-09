"use client";

import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import {
  TableBulkActionChrome,
  TableBulkActions,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { useBulkPriorityAction } from "./bulk-priority-picker";
import { useBulkStatusAction } from "./bulk-status-picker";
import { useDocumentBulkTagActions } from "./bulk-tag-picker";
import type { DocumentsBulkActionDescriptor } from "./documents-bulk-action-ids";

export function DocumentsBulkActions({
  onClear,
  onRetain,
  rowIds,
  selectedRows,
}: {
  onClear: () => void;
  onRetain: (rowIds: readonly string[]) => void;
  rowIds: readonly string[];
  selectedRows: readonly DocumentRowData[];
}) {
  const actions = useDocumentsBulkActionDescriptors(selectedRows, rowIds);
  return (
    <TableBulkActions
      actions={actions}
      chrome={TableBulkActionChrome.Labeled}
      rowIds={rowIds}
      selection={{ clear: onClear, retain: onRetain }}
    />
  );
}

export function useDocumentsBulkActionDescriptors(
  selectedRows: readonly DocumentRowData[],
  rowIds: readonly string[],
  noun?: CountNoun,
  issueBulkEditing = false
): readonly DocumentsBulkActionDescriptor[] {
  const statusAction = useBulkStatusAction(selectedRows, rowIds);
  const tagActions = useDocumentBulkTagActions(selectedRows, rowIds, noun);
  const priorityAction = useBulkPriorityAction(issueBulkEditing, selectedRows);

  const actions: DocumentsBulkActionDescriptor[] = [];
  if (statusAction) {
    actions.push(statusAction);
  }
  actions.push(priorityAction, ...tagActions);
  return actions;
}
