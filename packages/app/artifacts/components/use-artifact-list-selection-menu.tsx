"use client";

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { getRowTypeConfig } from "@repo/app/documents/components/table/row-type-registry";
import { useSelectionMarkComplete } from "@repo/app/documents/components/table/use-selection-mark-complete";
import { useDeleteRowItem } from "@repo/app/documents/hooks/use-delete-row-item";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { genericArtifactBulkRow } from "@repo/app/shared/bulk-actions/row-kind";
import { clearSelection } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-bulk-actions";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { rowContextMenuContent } from "@repo/app/shared/components/row-context-menu-items";
import {
  copyLinksMenuItem,
  deleteSelectionMenuItem,
  runEligibleContextAction,
} from "@repo/app/shared/components/selection-row-context-menu";
import { SelectedRowsDeleteDialog } from "@repo/app/shared/components/use-selected-rows-delete-confirmation";
import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import {
  type TableBulkSelectionControls,
  useTableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { useState } from "react";
import type { ArtifactListRowActionTarget } from "./artifact-list-row-actions";

/** The selected rows and settlement callbacks from the owning artifact list. */
export type ArtifactListMenuSelection = {
  clear: () => void;
  retain: (ids: readonly string[]) => void;
  rows: readonly GenericArtifact[];
};

/** ISS-14491 AC-3: the selected artifacts use the existing bulk writes and confirmation. */
export function useArtifactListSelectionMenu({
  canComplete,
  href,
  resolveTarget,
  selection,
}: {
  canComplete: boolean;
  href: (row: GenericArtifact) => string | undefined;
  resolveTarget: (id: string) => ArtifactListRowActionTarget | null;
  selection?: ArtifactListMenuSelection;
}) {
  const webUrl = useWebUrl();
  const [pendingDelete, setPendingDelete] = useState<PendingArtifactDelete>();
  const { confirmationDialog, requestConfirmation } =
    useMixedBulkActionConfirmation();
  const rows = selection?.rows ?? [];
  const selectedRows = rows.flatMap((row) => {
    const bulkRow = genericArtifactBulkRow(row);
    return bulkRow ? [bulkRow] : [];
  });
  const controls = useTableBulkSelectionControls(
    rows.map((row) => row.id),
    selection ?? EMPTY_SELECTION
  );
  const targets = new Map(
    rows.flatMap((row) => {
      const item = resolveTarget(row.id)?.item;
      return item ? [[row.id, item] as const] : [];
    })
  );
  const markComplete = useSelectionMarkComplete(
    canComplete
      ? Array.from(targets.values()).flatMap((item) =>
          item.kind === "document" ? [item.data] : []
        )
      : []
  );
  const deletableIds = [...targets].flatMap(([id, item]) =>
    getRowTypeConfig(item)?.deletable ? [id] : []
  );

  const withEligibleRows = (
    actionLabel: string,
    eligibleIds: readonly string[],
    execute: (
      selection: TableBulkSelectionControls
    ) => Promise<boolean> | boolean
  ) =>
    runEligibleContextAction({
      actionLabel,
      eligibleIds,
      execute,
      requestConfirmation,
      selectedRows,
      selection: controls,
    });

  return {
    content: () =>
      rowContextMenuContent([
        {
          key: "complete",
          items: [
            markComplete({
              requestConfirmation,
              selectedRows,
              selection: controls,
            }),
          ],
        },
        {
          key: "copy",
          items: [copyLinksMenuItem(rows.map((row) => webUrl(href(row))))],
        },
        {
          key: "delete",
          items: [
            deletableIds.length > 0
              ? deleteSelectionMenuItem(() =>
                  withEligibleRows("Delete", deletableIds, (current) => {
                    setPendingDelete({
                      ids: deletableIds,
                      selection: current,
                      targets,
                    });
                    return true;
                  })
                )
              : null,
          ],
        },
      ]),
    dialogs: (
      <>
        {confirmationDialog}
        {pendingDelete ? (
          <ArtifactSelectionDelete
            onClose={() => setPendingDelete(undefined)}
            pending={pendingDelete}
          />
        ) : null}
      </>
    ),
  };
}

const EMPTY_SELECTION = { clear: () => undefined, retain: () => undefined };

type PendingArtifactDelete = {
  ids: readonly string[];
  selection: TableBulkSelectionControls;
  targets: ReadonlyMap<string, DocumentRowItem>;
};

function ArtifactSelectionDelete({
  onClose,
  pending,
}: Readonly<{ onClose: () => void; pending: PendingArtifactDelete }>) {
  const deleteRow = useDeleteRowItem();
  return (
    <SelectedRowsDeleteDialog
      onClose={onClose}
      request={{
        ids: pending.ids,
        selection: pending.selection,
        remove: (id) => {
          const item = pending.targets.get(id);
          return item
            ? deleteRow(item, { silent: true })
            : Promise.resolve(false);
        },
      }}
    />
  );
}

/** Use the list controller's selection and anchor for both row menu settlement paths. */
export function artifactListMenuSelection(
  controller: Pick<
    ArtifactListShellController,
    "selectedArtifactIds" | "selectionAnchorId" | "setSelectedArtifactIds"
  >,
  rows: readonly GenericArtifact[]
): ArtifactListMenuSelection {
  return {
    clear: () =>
      clearSelection(
        controller.setSelectedArtifactIds,
        controller.selectionAnchorId
      ),
    retain: (ids) => controller.setSelectedArtifactIds(new Set(ids)),
    rows: rows.filter((row) => controller.selectedArtifactIds.has(row.id)),
  };
}
