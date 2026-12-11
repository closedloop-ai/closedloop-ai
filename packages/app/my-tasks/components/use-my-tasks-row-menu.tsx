"use client";

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getItemTitle } from "@repo/app/documents/components/table/document-tree";
import { useSelectionMarkComplete } from "@repo/app/documents/components/table/use-selection-mark-complete";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { IssueCreationDialog } from "@repo/app/issues/components/issue-creation/issue-creation-dialog";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { documentBulkKind } from "@repo/app/shared/bulk-actions/row-kind";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { useState } from "react";

/** My Tasks uses the shared Issue composer and status write for ISS-14491. */
export function useMyTasksRowMenu(documents: readonly DocumentRowData[]) {
  const [parent, setParent] = useState<DocumentRowData>();
  const { confirmationDialog, requestConfirmation } =
    useMixedBulkActionConfirmation();
  const markComplete = useSelectionMarkComplete(documents);

  return {
    requestSubIssue: setParent,
    renderSelectionComplete: (
      rows: readonly DocumentRowItem[],
      selection: TableBulkSelectionControls
    ) =>
      markComplete({
        requestConfirmation,
        selectedRows: rows.map((row) => ({
          id: row.data.id,
          kind:
            row.kind === "document"
              ? documentBulkKind(row.data.type)
              : row.kind,
          label: getItemTitle(row),
        })),
        selection,
      }),
    dialogs: (
      <>
        {confirmationDialog}
        {parent ? (
          <IssueCreationDialog
            initialDraft={{ projectId: parent.projectId }}
            onOpenChange={(open) => {
              if (!open) {
                setParent(undefined);
              }
            }}
            open
            parentIssue={parent}
          />
        ) : null}
      </>
    ),
  };
}
