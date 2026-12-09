"use client";

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import { branchDeleteDialogDescription } from "@repo/app/documents/components/table/row-type-registry";
import { useApiAdapterOptional } from "@repo/app/shared/api/provider";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import type { ListBulkContextSelection } from "@repo/app/shared/components/generic-artifact-surface/use-list-bulk-selection";
import {
  deleteSelectionMenuItem,
  registeredSelectionMenu,
  runEligibleContextAction,
} from "@repo/app/shared/components/selection-row-context-menu";
import { SelectedRowsDeleteDialog } from "@repo/app/shared/components/use-selected-rows-delete-confirmation";
import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { useState } from "react";
import { useDeleteBranch } from "../hooks/use-delete-branch";
import { branchBulkRow } from "../lib/branch-bulk-row";
import type { BranchRow } from "../lib/branch-row";

/** Reuse the Branches rail's move command and the Branch delete endpoint. */
export function useBranchSelectionRowMenu(
  context: ListBulkContextSelection<BranchRow> | undefined,
  href: ((row: BranchRow) => string) | undefined,
  hostCanMutate: boolean
) {
  const webUrl = useWebUrl();
  const api = useApiAdapterOptional();
  const [pending, setPending] = useState<PendingBranchDelete>();
  const { confirmationDialog, requestConfirmation } =
    useMixedBulkActionConfirmation();
  const artifactIds = new Map(
    context?.rows.flatMap((row) =>
      row.artifactId ? [[row.id, row.artifactId] as const] : []
    )
  );
  return {
    content: () => {
      if (!context) {
        return null;
      }
      const eligibleIds = [...artifactIds.keys()];
      const deleteItem =
        hostCanMutate && api && eligibleIds.length > 0
          ? deleteSelectionMenuItem(() =>
              runEligibleContextAction({
                actionLabel: "Delete",
                eligibleIds,
                execute: (selection) => {
                  setPending({ artifactIds, selection });
                  return true;
                },
                requestConfirmation,
                selectedRows: context.rows.map(branchBulkRow),
                selection: context.selection,
              })
            )
          : null;
      return registeredSelectionMenu({
        actionIds: BRANCH_CONTEXT_ACTIONS,
        context,
        deleteItem,
        urls: context.rows.map((row) => webUrl(href?.(row))),
      });
    },
    dialogs: (
      <>
        {confirmationDialog}
        {pending ? (
          <BranchSelectionDelete
            onClose={() => setPending(undefined)}
            pending={pending}
          />
        ) : null}
      </>
    ),
  };
}

const BRANCH_CONTEXT_ACTIONS = [ArtifactBulkAction.ChangeProject] as const;
const SILENT = { suppressDefaultErrorToast: true } as const;

type PendingBranchDelete = {
  artifactIds: ReadonlyMap<string, string>;
  selection: TableBulkSelectionControls;
};

function BranchSelectionDelete({
  onClose,
  pending,
}: Readonly<{ onClose: () => void; pending: PendingBranchDelete }>) {
  const deleteBranch = useDeleteBranch(SILENT);
  return (
    <SelectedRowsDeleteDialog
      description={branchDeleteDialogDescription}
      onClose={onClose}
      request={{
        ids: [...pending.artifactIds.keys()],
        selection: pending.selection,
        remove: async (id) => {
          const artifactId = pending.artifactIds.get(id);
          if (!artifactId) {
            return false;
          }
          const result = await deleteBranch.mutateAsync(artifactId);
          return result.deleted === true;
        },
      }}
    />
  );
}
