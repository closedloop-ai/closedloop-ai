"use client";

import { signedInIdentityChangeCount } from "@repo/app/shared/auth/signed-in-identity";
import {
  bulkDeleteConfirmationCopy,
  reportRowBulkDelete,
} from "@repo/app/shared/bulk-actions/bulk-delete-merge-copy";
import { deleteSelectedRows } from "@repo/app/shared/bulk-actions/delete-selected-rows";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { useState } from "react";
import { DeleteConfirmationDialog } from "./delete-confirmation-dialog";

/** Confirm once, write through the host, then retain only failed rows for retry. */
export function useSelectedRowsDeleteConfirmation(
  remove: (id: string) => Promise<boolean>,
  description?: (itemName: string) => string
) {
  const [pending, setPending] = useState<SelectedRowsDeleteRequest>();
  const request = (
    ids: readonly string[],
    selection: TableBulkSelectionControls
  ) => setPending({ ids, selection, remove });
  const dialog = pending ? (
    <SelectedRowsDeleteDialog
      description={description}
      onClose={() => setPending(undefined)}
      request={pending}
    />
  ) : null;
  return { dialog, request };
}

/** Mount the confirmation over a frozen selection, keeping only failures for retry. */
export function SelectedRowsDeleteDialog({
  description,
  onClose,
  request,
}: Readonly<{
  description?: (itemName: string) => string;
  onClose: () => void;
  request: SelectedRowsDeleteRequest;
}>) {
  const [ids, setIds] = useState(request.ids);
  const [selectionGeneration, setSelectionGeneration] = useState(() =>
    request.selection.getGeneration?.()
  );
  const [identityGeneration] = useState(signedInIdentityChangeCount);
  const [isDeleting, setIsDeleting] = useState(false);
  const { itemName, title } = bulkDeleteConfirmationCopy(ids.length);
  return (
    <DeleteConfirmationDialog
      description={description?.(itemName)}
      isPending={isDeleting}
      itemName={itemName}
      onConfirm={async () => {
        if (identityGeneration !== signedInIdentityChangeCount()) {
          onClose();
          return false;
        }
        setIsDeleting(true);
        try {
          const outcome = await deleteSelectedRows(ids, request.remove);
          if (identityGeneration !== signedInIdentityChangeCount()) {
            return false;
          }
          reportRowBulkDelete(outcome);
          // The write acts on captured IDs; only the originating selection can settle.
          const selectionIsCurrent =
            selectionGeneration === request.selection.getGeneration?.();
          if (outcome.failedIds.length === 0) {
            if (selectionIsCurrent) {
              request.selection.clear();
            }
            onClose();
            return true;
          }
          if (selectionIsCurrent) {
            request.selection.retain(outcome.failedIds);
            setSelectionGeneration(request.selection.getGeneration?.());
          }
          setIds(outcome.failedIds);
          return false;
        } finally {
          setIsDeleting(false);
        }
      }}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
      title={title}
    />
  );
}

/** Captured row IDs, removal and settlement for one confirmed action. */
type SelectedRowsDeleteRequest = {
  ids: readonly string[];
  remove: (id: string) => Promise<boolean>;
  selection: TableBulkSelectionControls;
};
