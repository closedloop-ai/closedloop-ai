"use client";

import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import type { BatchMutationResponse } from "@repo/api/src/types/batch-mutation-result";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  type BulkFavoriteCopy,
  bulkFavoriteActions,
} from "../../agents/components/sessions/sessions-bulk-favorite-action";
import {
  type BulkPriorityRowTarget,
  bulkPriorityRowWrite,
  useBulkPriorityPicker,
} from "../../documents/components/table/bulk-priority-picker";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "../../documents/hooks/bulk-artifact-invalidation";
import { useFavoriteArtifacts } from "../../documents/hooks/use-artifact-favorites";
import { useFavoriteArtifactIds } from "../../documents/hooks/use-favorite-artifact-ids";
import { useApiClient } from "../../shared/api/use-api-client";
import { executeBulkFavoriteChange } from "../../shared/bulk-actions/bulk-favorite-change";
import {
  BULK_FAVORITE_FAILED_MESSAGE,
  bulkFavoriteMessage,
  bulkFavoritePartialMessage,
} from "../../shared/bulk-actions/bulk-selection-copy";
import {
  type MixedBulkActionRequest,
  useMixedBulkActionConfirmation,
} from "../../shared/bulk-actions/mixed-action-confirmation";
import { registeredArtifactDescriptors } from "../../shared/bulk-actions/registered-artifact-actions";
import { createArtifactBulkActionRegistry } from "../../shared/bulk-actions/registry";
import type { ListBulkActions } from "../../shared/components/generic-artifact-surface/use-list-bulk-selection";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
} from "../../shared/lib/artifact-priority-ownership";
import { priorityAllowsUnset } from "../../shared/lib/priority-group-drop";
import { useBranchesDataSourceOptional } from "../data-source/provider";
import { useUpdateBranchPriority } from "../hooks/use-update-branch-priority";
import { branchBulkRow } from "../lib/branch-bulk-row";
import type { BranchRow } from "../lib/branch-row";
import { useBranchesBulkProjectMove } from "./use-branches-bulk-project-move";
import { useBranchesBulkTagActions } from "./use-branches-bulk-tag-actions";

export function useBranchesRegisteredBulkActions(
  rows: readonly BranchRow[],
  readOnly = false
): {
  actions: ListBulkActions<BranchRow>;
  confirmationDialog: ReactNode;
} {
  const tagActions = useBranchesBulkTagActions(rows, readOnly);
  const favorites = useFavoriteArtifactIds(
    useFavoriteArtifacts({ enabled: rows.length > 0 })
  );
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const source = useBranchesDataSourceOptional();
  const priorityMutation = useUpdateBranchPriority(undefined, {
    suppressDefaultErrorToast: true,
  });
  const priorityPicker = useBulkPriorityPicker(
    priorityAllowsUnset(
      ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Branch]
    )
  );
  const { requestConfirmation, confirmationDialog } =
    useMixedBulkActionConfirmation();
  const canWritePriority = !readOnly && Boolean(source?.updatePriority);
  const post = (route: string, body: unknown) =>
    apiClient.post<BatchMutationResponse>(route, body);
  const projectMove = useBranchesBulkProjectMove(post, requestConfirmation);
  if (readOnly) {
    return { actions: tagActions, confirmationDialog };
  }
  const invalidate = (artifactIds: readonly string[]) =>
    invalidateForBulkArtifactMutation(
      queryClient,
      bulkReceiptFromCommittedIds(artifactIds)
    );
  const onBulkChange = (
    changedRows: readonly ArtifactBranchRow[],
    favorited: boolean
  ) =>
    executeBulkFavoriteChange({
      artifactIdOf: (row) => row.artifactId,
      favorited,
      kind: ArtifactBulkKind.Branch,
      onApplied: invalidate,
      post,
      rows: changedRows,
    });
  const actions = (selectedRows: readonly BranchRow[]) => [
    ...(favorites.isUnavailable
      ? []
      : branchesFavoriteActions(
          selectedRows,
          favorites.favoriteIds,
          onBulkChange,
          post
        )),
    ...(canWritePriority
      ? branchesPriorityActions(
          selectedRows,
          post,
          (targets) =>
            bulkPriorityRowWrite({
              isPending: priorityMutation.isPending,
              targets,
              write: priorityMutation.mutateAsync,
            }),
          priorityPicker,
          requestConfirmation
        )
      : []),
    ...projectMove.actions(selectedRows),
    ...tagActions,
  ];
  return {
    actions,
    confirmationDialog: (
      <>
        {confirmationDialog}
        {projectMove.dialog}
      </>
    ),
  };
}

const BRANCHES_FAVORITE_COPY: BulkFavoriteCopy = {
  addLabel: "Favorite",
  removeLabel: "Remove from favorites",
  failed: BULK_FAVORITE_FAILED_MESSAGE,
  succeeded: bulkFavoriteMessage,
  partial: bulkFavoritePartialMessage,
};

type ArtifactBranchRow = BranchRow & { artifactId: string };

function hasArtifactId(row: BranchRow): row is ArtifactBranchRow {
  return Boolean(row.artifactId);
}

function branchesFavoriteActions(
  selectedRows: readonly BranchRow[],
  favoriteArtifactIds: ReadonlySet<string>,
  onBulkChange: (
    changedRows: readonly ArtifactBranchRow[],
    favorited: boolean
  ) => ReturnType<typeof executeBulkFavoriteChange>,
  post: (route: string, body: unknown) => Promise<BatchMutationResponse>
): readonly TableBulkActionDescriptor[] {
  const favoriteRows = selectedRows.filter(hasArtifactId);
  if (favoriteRows.length === 0) {
    return [];
  }
  const favoriteRowIds = new Set(favoriteRows.map((row) => row.id));
  const favoriteIds = new Set(
    favoriteRows
      .filter((row) => favoriteArtifactIds.has(row.artifactId))
      .map((row) => row.id)
  );
  const entries = createArtifactBulkActionRegistry({
    rows: selectedRows.map(branchBulkRow),
    host: {
      post,
      canPerform: (action) => action === ArtifactBulkAction.ChangeFavorite,
      canApply: (_action, row) => favoriteRowIds.has(row.id),
    },
  });
  const presentation = bulkFavoriteActions({
    copy: BRANCHES_FAVORITE_COPY,
    favorites: { favoriteIds, onBulkChange },
    rows: favoriteRows,
  })[0];
  if (!presentation) {
    return [];
  }
  return registeredArtifactDescriptors({
    entries,
    presentations: { [ArtifactBulkAction.ChangeFavorite]: presentation },
    favoriteIds,
    users: [],
    onCommitted: () => undefined,
    onMixedSelection: runWithoutConfirmation,
  });
}

function branchesPriorityActions(
  selectedRows: readonly BranchRow[],
  post: (route: string, body: unknown) => Promise<BatchMutationResponse>,
  rowWrite: (
    targets: readonly BulkPriorityRowTarget[]
  ) => ReturnType<typeof bulkPriorityRowWrite>,
  picker: ReturnType<typeof useBulkPriorityPicker>,
  onMixedSelection: (request: MixedBulkActionRequest) => boolean
): readonly TableBulkActionDescriptor[] {
  const targets = selectedRows.flatMap((row): BulkPriorityRowTarget[] =>
    row.priority === undefined
      ? []
      : [
          {
            id: row.id,
            artifactId: row.artifactId ?? row.id,
            priority: row.priority,
          },
        ]
  );
  if (targets.length === 0) {
    return [];
  }
  const write = rowWrite(targets);
  const priorityIds = new Set(targets.map((target) => target.id));
  const entries = createArtifactBulkActionRegistry({
    rows: selectedRows.map(branchBulkRow),
    host: {
      post,
      canPerform: (action) => action === ArtifactBulkAction.ChangePriority,
      canApply: (_action, row) => priorityIds.has(row.id),
      executors: { [ArtifactBulkAction.ChangePriority]: write.executor },
    },
  });
  return registeredArtifactDescriptors({
    managedActions: [ArtifactBulkAction.ChangePriority],
    entries,
    presentations: { [ArtifactBulkAction.ChangePriority]: picker(write) },
    favoriteIds: new Set(),
    users: [],
    onCommitted: () => undefined,
    onMixedSelection,
  });
}

function runWithoutConfirmation(request: MixedBulkActionRequest): boolean {
  request.execute().catch(() => undefined);
  return true;
}
