"use client";

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import {
  BatchItemFailureCode,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { isPriority } from "@repo/api/src/types/priority-contract";
import {
  isProjectStatus,
  ProjectStatus as ProjectStatusValue,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { useBulkPriorityAction } from "@repo/app/documents/components/table/bulk-priority-picker";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import {
  useFavoriteProject,
  useFavoriteProjects,
  useUnfavoriteProject,
  useUpdateProjectAssignee,
  useUpdateProjectPriority,
  useUpdateProjectStatus,
} from "@repo/app/projects/hooks/use-projects";
import { projectBulkRow } from "@repo/app/projects/lib/project-bulk-row";
import { PROJECT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { BULK_STATUS_ACTION_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  BULK_FIELD_UNDO_KIND,
  useRunBulkUndo,
} from "@repo/app/shared/bulk-actions/bulk-undo";
import { fieldCompletion } from "@repo/app/shared/bulk-actions/registered-action-completion";
import {
  registeredArtifactDescriptors,
  registeredUndoSupport,
  settleRegisteredArtifactAction,
} from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import type {
  ArtifactBulkActionEntry,
  ArtifactBulkExecution,
  ArtifactBulkExecutor,
} from "@repo/app/shared/bulk-actions/registry";
import { useArtifactBulkActions } from "@repo/app/shared/bulk-actions/use-artifact-bulk-actions";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import {
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import type {
  TableBulkActionDescriptor,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeftIcon } from "lucide-react";

export type ProjectIndexBulkSelection = {
  actions: readonly TableBulkActionDescriptor[];
  markComplete?: (
    ids: readonly string[],
    selection: TableBulkSelectionControls
  ) => Promise<boolean>;
  enabled: boolean;
  onChange: (selectedIds: ReadonlySet<string>) => void;
  selectedIds: ReadonlySet<string>;
};

export function useProjectIndexBulkActions(input: {
  projects: readonly ProjectWithDetails[];
  selectedIds: ReadonlySet<string>;
}): Pick<ProjectIndexBulkSelection, "actions" | "enabled" | "markComplete"> {
  const enabled = useFeatureFlagEnabledOptional(
    ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY
  );
  const favorites = useFavoriteProjects();
  const queryClient = useQueryClient();
  const runUndo = useRunBulkUndo();
  const favorite = useFavoriteProject(SILENT);
  const unfavorite = useUnfavoriteProject(SILENT);
  const updateOwner = useUpdateProjectAssignee(SILENT);
  const updateStatus = useUpdateProjectStatus(SILENT);
  const writeStatus = (
    projects: readonly Pick<ProjectWithDetails, "id">[],
    status: ProjectStatusValue
  ) =>
    executeProjectItems(projects, (project) =>
      updateStatus.mutateAsync({ projectId: project.id, status })
    );
  const updatePriority = useUpdateProjectPriority(SILENT);
  const priority = useBulkPriorityAction(true);
  const { data: organizationUsers } = useOrganizationUsers();
  const selectedProjects = input.projects.filter((project) =>
    input.selectedIds.has(project.id)
  );
  const rows = selectedProjects.map(projectBulkRow);
  const favoriteIds = new Set(
    favorites.data?.map((project) => project.id) ?? []
  );
  const users: User[] = (organizationUsers ?? []).map((user) => ({
    avatarUrl: user.avatarUrl ?? undefined,
    email: user.email,
    id: user.id,
    initials: getUserInitials(user.firstName, user.lastName),
    name: getUserDisplayName(user),
  }));
  const executors: Partial<Record<ArtifactBulkAction, ArtifactBulkExecutor>> = {
    [ArtifactBulkAction.ChangeFavorite]: (_rows, value) => {
      if (typeof value !== "boolean") {
        throw new TypeError(
          "Favorite bulk action requires a boolean target state"
        );
      }
      return executeProjectItems(selectedProjects, async (project) => {
        const isFavorite = favoriteIds.has(project.id);
        if (isFavorite === value) {
          return;
        }
        if (value) {
          await favorite.mutateAsync(project.id);
          return;
        }
        await unfavorite.mutateAsync(project.id);
      });
    },
    [ArtifactBulkAction.ChangeOwner]: (_rows, value) => {
      if (value !== null && typeof value !== "string") {
        throw new TypeError("Owner bulk action requires a user ID or null");
      }
      return executeProjectItems(selectedProjects, (project) =>
        updateOwner.mutateAsync({ projectId: project.id, assigneeId: value })
      );
    },
    [ArtifactBulkAction.ChangeStatus]: (_rows, value) => {
      if (!isProjectStatus(value)) {
        throw new TypeError("Status bulk action requires a Project status");
      }
      return writeStatus(selectedProjects, value);
    },
    [ArtifactBulkAction.ChangePriority]: (_rows, value) => {
      if (value !== null && !isPriority(value)) {
        throw new TypeError("Priority bulk action requires a priority or null");
      }
      return executeProjectItems(selectedProjects, (project) =>
        updatePriority.mutateAsync({ projectId: project.id, priority: value })
      );
    },
  };
  const entries = useArtifactBulkActions({
    rows,
    host: {
      executors,
      canPerform: (action) =>
        action !== ArtifactBulkAction.ChangeFavorite ||
        favorites.data !== undefined,
    },
  });
  const statusEntry = entries.find(
    (entry) => entry.id === ArtifactBulkAction.ChangeStatus
  );
  const presentations: Partial<
    Record<ArtifactBulkAction, TableBulkActionDescriptor>
  > = {
    [ArtifactBulkAction.ChangeStatus]: statusEntry
      ? projectStatusDescriptor(statusEntry)
      : undefined,
    [ArtifactBulkAction.ChangePriority]: {
      ...priority,
      undo: TableBulkActionUndo.Supported,
    },
  };
  return {
    enabled,
    markComplete: (ids, selection) =>
      settleRegisteredArtifactAction(
        {
          id: ArtifactBulkAction.ChangeStatus,
          supportedIds: [...ids],
          execute: () =>
            writeStatus(
              ids.map((id) => ({ id })),
              ProjectStatusValue.Completed
            ),
        },
        ProjectStatusValue.Completed,
        selection,
        () => undefined,
        fieldCompletion(
          PROJECT_STATUS_LABELS[ProjectStatusValue.Completed],
          BULK_FIELD_UNDO_KIND.status
        )
      ),
    actions: registeredArtifactDescriptors({
      entries,
      presentations,
      favoriteIds,
      users,
      onCommitted: () => undefined,
      undo: {
        run: runUndo,
        refresh: () =>
          queryClient.invalidateQueries({ queryKey: projectKeys.all }),
      },
    }),
  };
}

export async function executeProjectItems(
  projects: readonly Pick<ProjectWithDetails, "id">[],
  execute: (
    project: Pick<ProjectWithDetails, "id">
  ) => Promise<unknown> | undefined
): Promise<ArtifactBulkExecution> {
  const settlements = await Promise.allSettled(projects.map(execute));
  return {
    results: projects.map((project, index) =>
      settlements[index]?.status === "fulfilled"
        ? batchItemApplied(project.id)
        : batchItemFailed(project.id, BatchItemFailureCode.OutcomeUnknown)
    ),
    transactionIds: [],
  };
}

function projectStatusDescriptor(
  entry: ArtifactBulkActionEntry
): TableBulkActionDescriptor {
  return {
    emptyLabel: "No statuses available",
    icon: <ArrowRightLeftIcon />,
    id: ArtifactBulkAction.ChangeStatus,
    kind: "picker",
    label: BULK_STATUS_ACTION_LABEL,
    onSelect: (_ids, option, selection) =>
      settleRegisteredArtifactAction(
        entry,
        option.id,
        selection,
        () => undefined
      ),
    options: Object.values(ProjectStatusValue).map((status) => ({
      id: status,
      label: PROJECT_STATUS_LABELS[status],
    })),
    undo: registeredUndoSupport(entry, ArtifactBulkAction.ChangeStatus),
  };
}

const SILENT = { suppressDefaultErrorToast: true } as const;
