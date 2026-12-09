"use client";

import type { DocumentWithProject } from "@repo/api/src/types/document";
import { MoveEntityDialog } from "@repo/app/documents/components/move-entity-dialog";
import { toRowItem } from "@repo/app/documents/components/table/document-tree";
import { useDocumentsBulkActionDescriptors } from "@repo/app/documents/components/table/documents-bulk-actions";
import { DocumentsBulkRail } from "@repo/app/documents/components/table/documents-bulk-rail";
import { useDeleteRowItem } from "@repo/app/documents/hooks/use-delete-row-item";
import { ArtifactBulkActionBar } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { useSelectedRowsDeleteConfirmation } from "@repo/app/shared/components/use-selected-rows-delete-confirmation";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  TableBulkActionUndo,
  useTableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { TrashIcon } from "lucide-react";
import { useState } from "react";

export function ArtifactListBulkActions({
  issueBulkEditing = false,
  documents,
  onClear,
  onRetain,
  users,
}: {
  issueBulkEditing?: boolean;
  documents: DocumentWithProject[];
  onClear: () => void;
  onRetain: (ids: readonly string[]) => void;
  users?: readonly User[];
}) {
  return documents.length > 0 ? (
    <SelectedArtifactListBulkActions
      documents={documents}
      issueBulkEditing={issueBulkEditing}
      onClear={onClear}
      onRetain={onRetain}
      users={users}
    />
  ) : null;
}

function SelectedArtifactListBulkActions({
  issueBulkEditing,
  documents,
  onClear,
  onRetain,
  users,
}: {
  issueBulkEditing: boolean;
  documents: DocumentWithProject[];
  onClear: () => void;
  onRetain: (ids: readonly string[]) => void;
  users?: readonly User[];
}) {
  const railEnabled = useFeatureFlagEnabledOptional(
    ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY
  );
  const ids = documents.map((document) => document.id);
  const actions = useDocumentsBulkActionDescriptors(
    documents,
    ids,
    undefined,
    issueBulkEditing
  );
  const deleteRow = useDeleteRowItem();
  const documentsById = new Map(
    documents.map((document) => [document.id, document])
  );
  const deletion = useSelectedRowsDeleteConfirmation((id) => {
    const document = documentsById.get(id);
    return document
      ? deleteRow(toRowItem(document), { silent: true })
      : Promise.resolve(false);
  });
  const selection = useTableBulkSelectionControls(ids, {
    clear: onClear,
    retain: onRetain,
  });
  const requestDelete = () => deletion.request(ids, selection);
  const [moveOpen, setMoveOpen] = useState(false);
  return (
    <>
      {railEnabled && (
        <DocumentsBulkRail
          canBulkDelete={true}
          canBulkMove={true}
          canMerge={false}
          issueBulkEditing={issueBulkEditing}
          onBulkDelete={requestDelete}
          onBulkMove={() => setMoveOpen(true)}
          onClear={onClear}
          onMerge={onClear}
          onRetain={onRetain}
          selectedIds={ids}
          selectedRows={documents}
          users={users}
        />
      )}
      {!railEnabled && ids.length > 0 && (
        <ArtifactBulkActionBar
          actions={[
            ...actions,
            {
              id: "delete",
              kind: "command",
              label: "Delete",
              icon: <TrashIcon aria-hidden />,
              undo: TableBulkActionUndo.Unsupported,
              onSelect: requestDelete,
            },
          ]}
          onClear={onClear}
          onRetainSelection={onRetain}
          rowIds={ids}
        />
      )}
      {deletion.dialog}
      {moveOpen && (
        <MoveEntityDialog
          entities={documents.map((document) => ({
            id: document.id,
            projectId: document.projectId,
          }))}
          onOpenChange={setMoveOpen}
          onSuccess={onClear}
          open={moveOpen}
        />
      )}
    </>
  );
}
