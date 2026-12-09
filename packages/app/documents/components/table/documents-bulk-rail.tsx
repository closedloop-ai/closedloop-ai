"use client";

import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import {
  ARTIFACT_BULK_ACTION_SCOPE,
  ArtifactBulkAction,
} from "@repo/api/src/types/artifact-bulk-action";
import { BULK_PRIORITY_ACTION_ID } from "@repo/app/documents/components/table/bulk-priority-picker";
import { BULK_STATUS_ACTION_ID } from "@repo/app/documents/components/table/bulk-status-picker";
import {
  type DocumentsBulkActionDescriptor,
  DocumentsBulkActionId,
} from "@repo/app/documents/components/table/documents-bulk-action-ids";
import { useDocumentsBulkActionDescriptors } from "@repo/app/documents/components/table/documents-bulk-actions";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import { useFavoriteArtifacts } from "@repo/app/documents/hooks/use-artifact-favorites";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { useRunBulkUndo } from "@repo/app/shared/bulk-actions/bulk-undo";
import { moveToProjectBulkCommand } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import {
  descriptorBulkExecutor,
  registeredArtifactDescriptors,
} from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import { documentBulkKind } from "@repo/app/shared/bulk-actions/row-kind";
import { useArtifactBulkActions } from "@repo/app/shared/bulk-actions/use-artifact-bulk-actions";
import { ArtifactBulkActionBar } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "@repo/app/tags/lib/bulk-tag-labels";
import {
  type TableBulkActionDescriptor,
  TableBulkActionUndo,
} from "@repo/design-system/components/ui/table-bulk-actions";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { useQueryClient } from "@tanstack/react-query";
import { MergeIcon, TrashIcon } from "lucide-react";

export function DocumentsBulkRail({
  issueBulkEditing = false,
  canBulkDelete,
  canBulkMove,
  canMerge,
  moveUndo = TableBulkActionUndo.Supported,
  onBulkDelete,
  onBulkMove,
  onClear,
  onMerge,
  onRetain,
  selectedIds,
  selectedRows,
  users = [],
}: {
  issueBulkEditing?: boolean;
  canBulkDelete: boolean;
  canBulkMove: boolean;
  canMerge: boolean;
  moveUndo?: TableBulkActionUndo;
  onBulkDelete: () => void;
  onBulkMove: () => void;
  onClear: () => void;
  onMerge: () => void;
  onRetain: (rowIds: readonly string[]) => void;
  selectedIds: readonly string[];
  selectedRows: readonly DocumentRowData[];
  users?: readonly User[];
}) {
  const queryClient = useQueryClient();
  const favorites = useFavoriteArtifacts();
  const mutations = useDocumentsBulkActionDescriptors(
    selectedRows,
    selectedIds,
    ARTIFACT_NOUN,
    issueBulkEditing
  );
  const candidates = documentsRailActions({
    canBulkDelete,
    canBulkMove,
    canMerge,
    moveUndo,
    mutations,
    onBulkDelete,
    onBulkMove,
    onMerge,
  });
  const candidateById = new Map(
    candidates.map((action) => [action.id, action])
  );
  const presentations: Partial<
    Record<ArtifactBulkAction, TableBulkActionDescriptor>
  > = {
    [ArtifactBulkAction.ChangeStatus]: candidateById.get(BULK_STATUS_ACTION_ID),
    [ArtifactBulkAction.ChangePriority]: candidateById.get(
      BULK_PRIORITY_ACTION_ID
    ),
    [ArtifactBulkAction.AddTag]: candidateById.get(BULK_TAG_ACTION_ID),
    [ArtifactBulkAction.RemoveTag]: candidateById.get(
      BULK_REMOVE_TAG_ACTION_ID
    ),
    [ArtifactBulkAction.ChangeProject]: candidateById.get(
      DOCUMENTS_RAIL_MOVE_ACTION_ID
    ),
    [ArtifactBulkAction.Delete]: candidateById.get(
      DOCUMENTS_RAIL_DELETE_ACTION_ID
    ),
  };
  const selection = { clear: onClear, retain: onRetain };
  const executors = Object.fromEntries(
    Object.entries(presentations).flatMap(([action, descriptor]) =>
      descriptor &&
      action !== ArtifactBulkAction.ChangeStatus &&
      action !== ArtifactBulkAction.ChangePriority
        ? [[action, descriptorBulkExecutor(descriptor, selection)]]
        : []
    )
  );
  const runUndo = useRunBulkUndo();
  const rows = selectedRows.map((row) => ({
    id: row.id,
    kind: documentBulkKind(row.type),
    label: row.title || row.slug || row.id,
    prior: documentUndoPrior(row),
  }));
  const merge = candidateById.get(DOCUMENTS_RAIL_MERGE_ACTION_ID);
  const entries = useArtifactBulkActions({
    rows: rows.length === selectedIds.length ? rows : [],
    host: {
      executors,
      canPerform: (action) =>
        action !== ArtifactBulkAction.ChangeFavorite ||
        favorites.data !== undefined,
    },
    extras: merge
      ? [
          {
            id: merge.id,
            supportedIds: [...selectedIds],
            execute: (value) =>
              descriptorBulkExecutor(merge, selection)(rows, value),
          },
        ]
      : [],
  });
  const actions = registeredArtifactDescriptors({
    managedActions: [
      ArtifactBulkAction.ChangeStatus,
      ArtifactBulkAction.ChangePriority,
    ],
    entries,
    presentations,
    extras: merge ? [merge] : [],
    favoriteIds: new Set(favorites.data?.map((favorite) => favorite.id) ?? []),
    users,
    onCommitted: (ids) =>
      invalidateForBulkArtifactMutation(
        queryClient,
        bulkReceiptFromCommittedIds(ids)
      ),
    undo: {
      run: runUndo,
      refresh: (ids) =>
        invalidateForBulkArtifactMutation(
          queryClient,
          bulkReceiptFromCommittedIds(ids)
        ),
    },
  });
  return (
    <ArtifactBulkActionBar
      actions={actions}
      onClear={onClear}
      onRetainSelection={onRetain}
      rowIds={selectedIds}
    />
  );
}

export function documentsRailActions({
  canBulkDelete,
  canBulkMove,
  canMerge,
  moveUndo = TableBulkActionUndo.Supported,
  mutations,
  onBulkDelete,
  onBulkMove,
  onMerge,
}: {
  canBulkDelete: boolean;
  canBulkMove: boolean;
  canMerge: boolean;
  moveUndo?: TableBulkActionUndo;
  mutations: readonly DocumentsBulkActionDescriptor[];
  onBulkDelete: () => void;
  onBulkMove: () => void;
  onMerge: () => void;
}): readonly DocumentsRailActionDescriptor[] {
  return [
    ...mutations,
    ...(canMerge ? [mergeAction(onMerge)] : []),
    ...(canBulkMove ? [moveAction(onBulkMove, moveUndo)] : []),
    ...(canBulkDelete ? [deleteAction(onBulkDelete)] : []),
  ];
}

export const DOCUMENTS_RAIL_MERGE_ACTION_ID = "documents-merge";
export const DOCUMENTS_RAIL_MOVE_ACTION_ID = "documents-move";
export const DOCUMENTS_RAIL_DELETE_ACTION_ID = "documents-delete";

export const DOCUMENTS_RAIL_SESSION_AUTH_ONLY = "session_auth_only" as const;

export const DocumentsRailActionId = {
  ...DocumentsBulkActionId,
  ChangeFavorite: ArtifactBulkAction.ChangeFavorite,
  ChangeOwner: ArtifactBulkAction.ChangeOwner,
  ChangeProject: DOCUMENTS_RAIL_MOVE_ACTION_ID,
  Delete: DOCUMENTS_RAIL_DELETE_ACTION_ID,
  Merge: DOCUMENTS_RAIL_MERGE_ACTION_ID,
} as const;
export type DocumentsRailActionId =
  (typeof DocumentsRailActionId)[keyof typeof DocumentsRailActionId];

export type DocumentsRailActionDescriptor = TableBulkActionDescriptor & {
  id: DocumentsRailActionId;
};

export type DocumentsRailPermission =
  | ApiKeyScope
  | typeof DOCUMENTS_RAIL_SESSION_AUTH_ONLY;

export const DOCUMENTS_RAIL_ACTION_PERMISSIONS = {
  [DocumentsRailActionId.ChangeFavorite]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangeFavorite],
  [DocumentsRailActionId.ChangeOwner]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangeOwner],
  [DocumentsRailActionId.ChangeStatus]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangeStatus],
  [DocumentsRailActionId.ChangePriority]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangePriority],
  [DocumentsRailActionId.AddTag]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.AddTag],
  [DocumentsRailActionId.RemoveTag]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.RemoveTag],
  [DocumentsRailActionId.ChangeProject]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.ChangeProject],
  [DocumentsRailActionId.Delete]:
    ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.Delete],
  [DocumentsRailActionId.Merge]: DOCUMENTS_RAIL_SESSION_AUTH_ONLY,
} as const satisfies Record<DocumentsRailActionId, DocumentsRailPermission>;

function mergeAction(onMerge: () => void): DocumentsRailActionDescriptor {
  return {
    icon: <MergeIcon className="h-4 w-4" />,
    id: DOCUMENTS_RAIL_MERGE_ACTION_ID,
    kind: "command",
    label: "Merge",
    onSelect: onMerge,
    undo: TableBulkActionUndo.Unsupported,
  };
}

function moveAction(
  onBulkMove: () => void,
  undo: TableBulkActionUndo
): DocumentsRailActionDescriptor {
  return {
    ...moveToProjectBulkCommand(DOCUMENTS_RAIL_MOVE_ACTION_ID, onBulkMove),
    undo,
  };
}

export function documentUndoPrior(
  row: Pick<DocumentRowData, "status" | "priority" | "assigneeId">
): NonNullable<ArtifactBulkRow["prior"]> {
  return {
    [ArtifactBulkAction.ChangeStatus]: row.status,
    [ArtifactBulkAction.ChangePriority]: row.priority ?? null,
    [ArtifactBulkAction.ChangeOwner]: row.assigneeId ?? null,
  };
}

function deleteAction(onBulkDelete: () => void): DocumentsRailActionDescriptor {
  return {
    icon: <TrashIcon className="h-4 w-4" />,
    id: DOCUMENTS_RAIL_DELETE_ACTION_ID,
    kind: "command",
    label: "Delete",
    onSelect: onBulkDelete,
    undo: TableBulkActionUndo.Unsupported,
  };
}
