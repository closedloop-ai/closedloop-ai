"use client";

import { projectBulkRow } from "@repo/app/projects/lib/project-bulk-row";
import { PROJECT_NOUN } from "@repo/app/projects/lib/project-noun";
import { canMarkProjectComplete } from "@repo/app/projects/lib/project-status-actions";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import {
  mixedBulkActionCopy,
  useMixedBulkActionConfirmation,
} from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ListBulkContextSelection } from "@repo/app/shared/components/generic-artifact-surface/use-list-bulk-selection";
import { rowContextMenuContent } from "@repo/app/shared/components/row-context-menu-items";
import {
  copyLinksMenuItem,
  deleteSelectionMenuItem,
  markSelectionCompleteItem,
  runEligibleContextAction,
  SELECTION_ROW_MENU_LABELS,
} from "@repo/app/shared/components/selection-row-context-menu";
import { useSelectedRowsDeleteConfirmation } from "@repo/app/shared/components/use-selected-rows-delete-confirmation";
import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import type { ProjectIndexBulkSelection } from "./project-index-bulk-actions";

/** ISS-14491: reuse the Projects host's existing mutations for selected rows. */
export function useProjectSelectionRowMenu({
  href,
  markComplete,
  onDelete,
}: {
  href: (row: ProjectSummaryRow) => string;
  markComplete: ProjectIndexBulkSelection["markComplete"];
  onDelete: (id: string) => Promise<boolean>;
}) {
  const webUrl = useWebUrl();
  const { confirmationDialog, requestConfirmation } =
    useMixedBulkActionConfirmation(PROJECT_CONFIRMATION_COPY);
  const deletion = useSelectedRowsDeleteConfirmation(onDelete);

  return {
    content: ({
      rows,
      selection,
    }: ListBulkContextSelection<ProjectSummaryRow>) => {
      const completeIds = rows.flatMap((row) =>
        row.status && canMarkProjectComplete(row.status) ? [row.id] : []
      );
      return rowContextMenuContent([
        {
          key: "complete",
          items: [
            markComplete && completeIds.length > 0
              ? markSelectionCompleteItem(() =>
                  runEligibleContextAction({
                    actionLabel: SELECTION_ROW_MENU_LABELS.markComplete,
                    eligibleIds: completeIds,
                    execute: (current) => markComplete(completeIds, current),
                    requestConfirmation,
                    selectedRows: rows.map(projectBulkRow),
                    selection,
                  })
                )
              : null,
          ],
        },
        {
          key: "copy",
          items: [copyLinksMenuItem(rows.map((row) => webUrl(href(row))))],
        },
        {
          key: "delete",
          items: [
            deleteSelectionMenuItem(() =>
              deletion.request(
                rows.map((row) => row.id),
                selection
              )
            ),
          ],
        },
      ]);
    },
    dialogs: (
      <>
        {confirmationDialog}
        {deletion.dialog}
      </>
    ),
  };
}

const PROJECT_CONFIRMATION_COPY = mixedBulkActionCopy(PROJECT_NOUN);
