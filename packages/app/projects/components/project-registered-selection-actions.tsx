"use client";

import {
  ArtifactBulkAction,
  type ArtifactBulkAction as ArtifactBulkActionValue,
} from "@repo/api/src/types/artifact-bulk-action";
import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { MoveEntityDialog } from "@repo/app/documents/components/move-entity-dialog";
import {
  statusUpdateErrorMessage,
  useBulkStatusAction,
} from "@repo/app/documents/components/table/bulk-status-picker";
import {
  DOCUMENTS_RAIL_DELETE_ACTION_ID,
  DOCUMENTS_RAIL_MERGE_ACTION_ID,
  DOCUMENTS_RAIL_MOVE_ACTION_ID,
  documentsRailActions,
  documentUndoPrior,
} from "@repo/app/documents/components/table/documents-bulk-rail";
import { computeDeleteDialogCopy } from "@repo/app/documents/components/table/documents-view-helpers";
import { MergeDocumentsDialog } from "@repo/app/documents/components/table/merge-documents-dialog";
import {
  useBatchDeleteDocuments,
  useMergeDocuments,
} from "@repo/app/documents/hooks/use-documents";
import {
  type DocumentRowData,
  documentRowFromArtifact,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { findMergeCandidates } from "@repo/app/documents/lib/table-row-actions";
import {
  reportBulkDelete,
  reportMerged,
} from "@repo/app/shared/bulk-actions/bulk-delete-merge-copy";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import {
  descriptorBulkExecutor,
  registeredArtifactDescriptors,
} from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import {
  genericArtifactBulkRow,
  genericBulkPageKinds,
} from "@repo/app/shared/bulk-actions/row-kind";
import { useArtifactBulkActions } from "@repo/app/shared/bulk-actions/use-artifact-bulk-actions";
import { DeleteConfirmationDialog } from "@repo/app/shared/components/delete-confirmation-dialog";
import { ArtifactBulkActionBar } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { normalizeArtifactHierarchySelection } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-hierarchy";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { useBulkTagFamilyActions } from "@repo/app/tags/components/bulk-tag-action";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "@repo/app/tags/lib/bulk-tag-labels";
import { selectionTagIds } from "@repo/app/tags/lib/selection-tag-ids";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { useState } from "react";
import {
  projectPriorityPrior,
  useProjectSelectionPriority,
} from "../hooks/use-project-selection-priority";
import { ProjectSelectionActions } from "./project-artifact-selection-actions";
import { ProjectSelectionPriorityAction } from "./project-selection-priority-action";

export function ProjectListSelectionActions(props: {
  artifactsById: ReadonlyMap<string, DetailedArtifact>;
  favoriteIds: ReadonlySet<string>;
  favoritesLoaded: boolean;
  hierarchyRows?: readonly GenericArtifact[];
  moveEnabled: boolean;
  onClear: () => void;
  onFavorite: () => void;
  onMove: (projectId: string, rowIds?: readonly string[]) => Promise<unknown>;
  onRetain: (ids: readonly string[]) => void;
  project: ProjectWithDetails;
  projects: readonly ProjectWithDetails[];
  selectedIds: ReadonlySet<string>;
  selectedRows: readonly GenericArtifact[];
  teamId?: string;
  users: readonly User[];
}) {
  const enabled = useFeatureFlagEnabledOptional(
    ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY
  );
  if (!enabled) {
    return (
      <ProjectSelectionActions
        moveEnabled={props.moveEnabled}
        onClear={props.onClear}
        onFavorite={props.onFavorite}
        onMove={props.onMove}
        priorityAction={
          <ProjectSelectionPriorityAction
            artifactsById={props.artifactsById}
            onClear={props.onClear}
            onRetain={props.onRetain}
            selectedRows={props.selectedRows}
          />
        }
        projects={[...props.projects]}
        selectedIds={props.selectedIds}
      />
    );
  }
  return <ProjectRegisteredSelectionActions {...props} />;
}

export function ProjectRegisteredSelectionActions({
  artifactsById,
  project,
  favoriteIds,
  favoritesLoaded,
  hierarchyRows,
  onClear,
  onRetain,
  selectedRows,
  teamId,
  users,
}: {
  artifactsById: ReadonlyMap<string, DetailedArtifact>;
  project: DocumentRowData["project"];
  favoriteIds: ReadonlySet<string>;
  favoritesLoaded: boolean;
  hierarchyRows?: readonly GenericArtifact[];
  onClear: () => void;
  onRetain: (ids: readonly string[]) => void;
  selectedRows: readonly GenericArtifact[];
  teamId?: string;
  users: readonly User[];
}) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargetIds, setDeleteTargetIds] = useState<readonly string[]>([]);
  const [moveTargetIds, setMoveTargetIds] = useState<readonly string[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const { requestConfirmation, confirmationDialog } =
    useMixedBulkActionConfirmation();
  const deleteMutation = useBatchDeleteDocuments();
  const mergeMutation = useMergeDocuments();
  const priority = useProjectSelectionPriority();
  const ids = selectedRows.map((row) => row.id);
  const documentRows = selectedRows.flatMap((row) => {
    const artifact = artifactsById.get(row.id);
    const document = artifact && documentRowFromArtifact(artifact, project);
    return document ? [document] : [];
  });
  const documentRowById = new Map(documentRows.map((row) => [row.id, row]));
  const rows = selectedRows.flatMap((row) => {
    const bulkRow = genericArtifactBulkRow(row);
    const document = documentRowById.get(row.id);
    const artifact = artifactsById.get(row.id);
    return bulkRow
      ? [
          {
            ...bulkRow,
            prior: document
              ? documentUndoPrior(document)
              : projectPriorityPrior(artifact),
          },
        ]
      : [];
  });
  const status = useBulkStatusAction(
    documentRows,
    documentRows.map((row) => row.id),
    { preservePageAction: true }
  );
  const statusApplicableIds = new Set(status?.applicableIds ?? []);
  const tagTargets = selectedRows.map((row) => ({
    artifactId: row.id,
    canApply: true,
    rowId: row.id,
  }));
  const tags = useBulkTagFamilyActions({
    addTargets: tagTargets,
    removeTargets: tagTargets,
    removeTagIds: selectionTagIds(
      ids,
      new Map(ids.map((id) => [id, artifactsById.get(id)?.tags]))
    ),
    noun: ARTIFACT_NOUN,
  });
  const baseDocumentActions = documentsRailActions({
    canBulkDelete: true,
    canBulkMove: true,
    canMerge: findMergeCandidates(new Set(ids), documentRows) !== null,
    mutations: [],
    onBulkDelete: () => setDeleteOpen(true),
    onBulkMove: () => undefined,
    onMerge: () => setMergeOpen(true),
  });
  const baseDeleteAction = baseDocumentActions.find(
    (action) => action.id === DOCUMENTS_RAIL_DELETE_ACTION_ID
  );
  const deleteAction =
    baseDeleteAction?.kind === "command"
      ? {
          ...baseDeleteAction,
          onSelect: (rowIds: readonly string[]) => {
            setDeleteTargetIds(rowIds);
            setDeleteOpen(true);
          },
        }
      : undefined;
  const baseMoveAction = baseDocumentActions.find(
    (action) => action.id === DOCUMENTS_RAIL_MOVE_ACTION_ID
  );
  const moveAction =
    baseMoveAction?.kind === "command"
      ? {
          ...baseMoveAction,
          onSelect: (rowIds: readonly string[]) =>
            setMoveTargetIds(
              normalizeArtifactHierarchySelection(
                hierarchyRows ?? selectedRows,
                new Set(rowIds)
              )
            ),
        }
      : undefined;
  const mergeAction = baseDocumentActions.find(
    (action) => action.id === DOCUMENTS_RAIL_MERGE_ACTION_ID
  );
  const presentations: Partial<
    Record<ArtifactBulkActionValue, TableBulkActionDescriptor>
  > = {
    [ArtifactBulkAction.ChangeStatus]: status ?? undefined,
    [ArtifactBulkAction.AddTag]: tags.find(
      (action) => action.id === BULK_TAG_ACTION_ID
    ),
    [ArtifactBulkAction.RemoveTag]: tags.find(
      (action) => action.id === BULK_REMOVE_TAG_ACTION_ID
    ),
    [ArtifactBulkAction.ChangeProject]: moveAction,
    [ArtifactBulkAction.Delete]: deleteAction,
  };
  const selection = { clear: onClear, retain: onRetain };
  const executors = Object.fromEntries(
    Object.entries(presentations).flatMap(([action, descriptor]) =>
      descriptor
        ? [[action, descriptorBulkExecutor(descriptor, selection)]]
        : []
    )
  );
  executors[ArtifactBulkAction.ChangePriority] = priority.execute;
  if (status) {
    executors[ArtifactBulkAction.ChangeStatus] = async (
      applicableRows,
      value
    ) => {
      const option = status.options.find((candidate) => candidate.id === value);
      if (!option) {
        throw new RangeError("Status is not available for this selection");
      }
      try {
        const response = await status.executeForRegistry(
          applicableRows.map((row) => row.id),
          option.id
        );
        return {
          results: response.results,
          transactionIds: response.transactionId
            ? [response.transactionId]
            : [],
        };
      } catch (error) {
        return {
          results: [],
          transactionIds: [],
          failureMessage: statusUpdateErrorMessage(
            error,
            applicableRows.length,
            option.label
          ),
        };
      }
    };
  }
  const entries = useArtifactBulkActions({
    rows: rows.length === selectedRows.length ? rows : [],
    host: {
      executors,
      pageKinds: genericBulkPageKinds(),
      canApply: (action, row) =>
        action !== ArtifactBulkAction.ChangeStatus ||
        statusApplicableIds.has(row.id),
      canPerform: (action) =>
        action !== ArtifactBulkAction.ChangeFavorite || favoritesLoaded,
    },
    extras: mergeAction
      ? [
          {
            id: mergeAction.id,
            supportedIds: ids,
            execute: (value) =>
              descriptorBulkExecutor(mergeAction, selection)(rows, value),
          },
        ]
      : [],
  });
  const priorityEntry = entries.find(
    (entry) => entry.id === ArtifactBulkAction.ChangePriority
  );
  const actions = registeredArtifactDescriptors({
    entries,
    presentations: {
      ...presentations,
      [ArtifactBulkAction.ChangePriority]: priority.presentation(priorityEntry),
    },
    extras: mergeAction ? [mergeAction] : [],
    favoriteIds,
    users,
    onCommitted: (committedIds, action) => {
      if (action === ArtifactBulkAction.ChangeStatus) {
        return;
      }
      return priority.invalidateCommitted(committedIds);
    },
    undo: priority.undo,
    onMixedSelection: requestConfirmation,
  });
  if (ids.length === 0) {
    return null;
  }
  const mergeCandidates = findMergeCandidates(new Set(ids), documentRows);
  const deleteCopy = computeDeleteDialogCopy({
    bulkCount: deleteTargetIds.length,
    deleteTarget: null,
    config: null,
  });
  const confirmDelete = async () => {
    if (deleteTargetIds.length === 0) {
      return false;
    }
    const result = await deleteMutation.mutateAsync([...deleteTargetIds]);
    reportBulkDelete(
      result.deletedIds.length,
      result.failedIds.length,
      BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
    );
    const failedIds = new Set(result.failedIds);
    const targetedIds = new Set(deleteTargetIds);
    setDeleteTargetIds(deleteTargetIds.filter((id) => failedIds.has(id)));
    const retainedIds = ids.filter(
      (id) => !targetedIds.has(id) || failedIds.has(id)
    );
    if (retainedIds.length > 0) {
      onRetain(retainedIds);
    } else {
      onClear();
    }
    return result.failedIds.length === 0;
  };
  return (
    <>
      <div data-preserve-artifact-selection="">
        <ArtifactBulkActionBar
          actions={actions}
          noun={ARTIFACT_NOUN}
          onClear={onClear}
          onRetainSelection={onRetain}
          rowIds={ids}
        />
      </div>
      {confirmationDialog}
      {moveTargetIds.length > 0 ? (
        <MoveEntityDialog
          entities={moveTargetIds.map((id) => ({
            id,
            projectId: artifactsById.get(id)?.projectId ?? project?.id ?? null,
          }))}
          onOpenChange={(open) => {
            if (!open) {
              setMoveTargetIds([]);
            }
          }}
          onSuccess={onClear}
          open
          teamId={teamId}
        />
      ) : null}
      <DeleteConfirmationDialog
        description={deleteCopy.description}
        isPending={deleteMutation.isPending}
        itemName={deleteCopy.itemName}
        onConfirm={confirmDelete}
        onOpenChange={setDeleteOpen}
        open={deleteOpen}
        title={deleteCopy.title}
      />
      {mergeCandidates ? (
        <MergeDocumentsDialog
          artifacts={mergeCandidates}
          error={mergeError}
          isPending={mergeMutation.isPending}
          onConfirm={async (primaryDocumentId, secondaryDocumentId) => {
            setMergeError(null);
            try {
              await mergeMutation.mutateAsync({
                primaryDocumentId,
                secondaryDocumentId,
              });
              reportMerged(
                mergeCandidates,
                primaryDocumentId,
                secondaryDocumentId
              );
              setMergeOpen(false);
              onClear();
            } catch (error) {
              setMergeError(
                error instanceof Error
                  ? error.message
                  : "Failed to merge artifacts"
              );
            }
          }}
          onOpenChange={setMergeOpen}
          open={mergeOpen}
        />
      ) : null}
    </>
  );
}
