"use client";

import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign";
import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
  type BatchItemResult,
  type BatchMutationResponse,
  batchMutationResponseSchema,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { sessionBulkRow } from "@repo/app/agents/lib/session-bulk-row";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SESSIONS_NOUN } from "@repo/app/agents/lib/sessions-noun";
import {
  type BulkPriorityRowTarget,
  bulkPriorityRowWrite,
  useBulkPriorityPicker,
} from "@repo/app/documents/components/table/bulk-priority-picker";
import {
  bulkReceiptFromCommittedIds,
  invalidateForBulkArtifactMutation,
} from "@repo/app/documents/hooks/bulk-artifact-invalidation";
import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import { batchMutationSelectionOutcome } from "@repo/app/shared/bulk-actions/batch-mutation-selection";
import { executeBulkFavoriteChange } from "@repo/app/shared/bulk-actions/bulk-favorite-change";
import { useMixedBulkActionConfirmation } from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import {
  MOVE_TO_PROJECT_BULK_ACTION_LABEL,
  MoveToProjectBulkActionIcon,
} from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import {
  descriptorBulkExecutor,
  registeredArtifactDescriptors,
} from "@repo/app/shared/bulk-actions/registered-artifact-actions";
import {
  type ArtifactBulkActionEntry,
  type ArtifactBulkRow,
  createArtifactBulkActionRegistry,
} from "@repo/app/shared/bulk-actions/registry";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import type { ArtifactPriorityMutation } from "@repo/app/shared/hooks/use-artifact-priority-mutation";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { priorityAllowsUnset } from "@repo/app/shared/lib/priority-group-drop";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "@repo/app/tags/lib/bulk-tag-labels";
import type { TableBulkActionDescriptor } from "@repo/design-system/components/ui/table-bulk-actions";
import { pluralize } from "@repo/design-system/lib/count-noun";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
  AgentSessionCapability,
  type AgentSessionsDataSource,
  agentSessionSourceSupports,
} from "../../data-source/agent-sessions-data-source";
import { useAgentSessionsDataSourceOptional } from "../../data-source/provider";
import { useUpdateSessionPriorityOptional } from "../../hooks/use-update-session-priority";
import { sessionsFavoriteBulkActions } from "./sessions-bulk-favorite-action";
import { sessionsBulkPickerAction } from "./sessions-bulk-picker-action";
import type { SessionsFavoriteController } from "./sessions-list-interactions";

export function useSessionsRegisteredBulkActions(input: {
  favorites?: SessionsFavoriteController;
  items: readonly AgentSessionListItem[];
  readOnly?: boolean;
  tagActions: readonly TableBulkActionDescriptor[];
}): {
  actions:
    | readonly TableBulkActionDescriptor[]
    | ((
        rows: readonly SessionTableRow[]
      ) => readonly TableBulkActionDescriptor[]);
  confirmationDialog: ReactNode;
} {
  const enabled = useFeatureFlagEnabledOptional(
    ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY
  );
  const apiClient = useApiClientOptional();
  const queryClient = useQueryClient();
  const { requestConfirmation, confirmationDialog } =
    useMixedBulkActionConfirmation();
  const writable = enabled && !input.readOnly && apiClient !== null;
  const projects = useQuery({
    queryKey: projectKeys.list({ teamId: undefined }),
    queryFn: () => {
      if (!apiClient) {
        throw new Error("Sessions project catalog requires the API");
      }
      return apiClient.get<ProjectWithDetails[]>("/projects");
    },
    enabled: writable,
  });
  const source = useAgentSessionsDataSourceOptional();
  const priorityMutation = useUpdateSessionPriorityOptional(undefined, {
    suppressDefaultErrorToast: true,
  });
  const [batchPriorityPending, setBatchPriorityPending] = useState(false);
  const priorityPicker = useBulkPriorityPicker(
    priorityAllowsUnset(
      ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Session]
    )
  );

  if (!writable) {
    return { actions: input.tagActions, confirmationDialog };
  }

  const itemById = new Map(input.items.map((item) => [item.id, item]));
  const post = (route: string, body: unknown) =>
    apiClient.post<BatchMutationResponse>(route, body);
  const invalidate = (ids: readonly string[]) =>
    invalidateForBulkArtifactMutation(
      queryClient,
      bulkReceiptFromCommittedIds(ids)
    );

  const actions = (selectedRows: readonly SessionTableRow[]) => {
    const selectedById = new Map(selectedRows.map((row) => [row.id, row]));
    const rows: ArtifactBulkRow[] = selectedRows.map(sessionBulkRow);
    const ids = rows.map((row) => row.id);
    const addTag = input.tagActions.find(
      (action) => action.id === BULK_TAG_ACTION_ID
    );
    const removeTag = input.tagActions.find(
      (action) => action.id === BULK_REMOVE_TAG_ACTION_ID
    );
    const selection = {
      clear: () => undefined,
      retain: () => undefined,
    };
    const { priority, priorityIds } = sessionPriorityWrite(
      selectedRows,
      source,
      priorityMutation,
      {
        batchPending: batchPriorityPending,
        invalidate,
        setBatchPending: setBatchPriorityPending,
      }
    );
    const entries = createArtifactBulkActionRegistry({
      rows,
      host: {
        post,
        canPerform: (action) => {
          if (action === ArtifactBulkAction.ChangeFavorite) {
            return (
              Boolean(input.favorites?.onBulkChange) &&
              !input.favorites?.isUnavailable
            );
          }
          if (action === ArtifactBulkAction.ChangeOwner) {
            return false;
          }
          if (action === ArtifactBulkAction.ChangePriority) {
            return priority !== undefined;
          }
          if (action === ArtifactBulkAction.ChangeProject) {
            return (
              projects.data !== undefined && ids.every((id) => itemById.has(id))
            );
          }
          if (
            action === ArtifactBulkAction.AddTag ||
            action === ArtifactBulkAction.RemoveTag
          ) {
            return input.tagActions.length > 0;
          }
          return true;
        },
        canApply: (action, row) => {
          if (action === ArtifactBulkAction.ChangePriority) {
            return priorityIds.has(row.id);
          }
          if (
            action !== ArtifactBulkAction.AddTag &&
            action !== ArtifactBulkAction.RemoveTag
          ) {
            return true;
          }
          return selectedById.get(row.id)?.tagPermissions?.canApply === true;
        },
        executors: {
          ...(priority
            ? { [ArtifactBulkAction.ChangePriority]: priority.executor }
            : {}),
          ...(addTag
            ? {
                [ArtifactBulkAction.AddTag]: descriptorBulkExecutor(
                  addTag,
                  selection
                ),
              }
            : {}),
          ...(removeTag
            ? {
                [ArtifactBulkAction.RemoveTag]: descriptorBulkExecutor(
                  removeTag,
                  selection
                ),
              }
            : {}),
        },
      },
    });
    const favorite = entries.find(
      (entry) => entry.id === ArtifactBulkAction.ChangeFavorite
    );
    const move = entries.find(
      (entry) => entry.id === ArtifactBulkAction.ChangeProject
    );
    const presentations = {
      [ArtifactBulkAction.ChangeFavorite]:
        favorite && input.favorites
          ? sessionsFavoriteBulkActions({
              favorites: {
                ...input.favorites,
                onBulkChange: (changedRows, target) =>
                  executeBulkFavoriteChange({
                    artifactIdOf: (row) => row.id,
                    favorited: target,
                    kind: ArtifactBulkKind.Session,
                    onApplied: invalidate,
                    post,
                    rows: changedRows,
                  }),
              },
              rows: selectedRows,
            })[0]
          : undefined,
      [ArtifactBulkAction.ChangeProject]: move
        ? sessionMoveDescriptor(
            move,
            projects.data ?? [],
            ids,
            itemById,
            post,
            invalidate
          )
        : undefined,
      [ArtifactBulkAction.ChangePriority]: priority
        ? priorityPicker(priority)
        : undefined,
      [ArtifactBulkAction.AddTag]: addTag,
      [ArtifactBulkAction.RemoveTag]: removeTag,
    };
    return registeredArtifactDescriptors({
      managedActions: [
        ArtifactBulkAction.ChangeProject,
        ArtifactBulkAction.ChangePriority,
      ],
      entries,
      presentations,
      favoriteIds: input.favorites?.favoriteIds ?? new Set(),
      users: [],
      onCommitted: (committedIds) => invalidate(committedIds),
      onMixedSelection: requestConfirmation,
    });
  };
  return { actions, confirmationDialog };
}

function sessionMoveDescriptor(
  entry: ArtifactBulkActionEntry,
  projects: readonly { id: string; name: string }[],
  selectedIds: readonly string[],
  itemById: ReadonlyMap<string, AgentSessionListItem>,
  post: (route: string, body: unknown) => Promise<BatchMutationResponse>,
  invalidate: (ids: readonly string[]) => void
): TableBulkActionDescriptor {
  return sessionsBulkPickerAction({
    command: {
      options: [
        ...projects.map((project) => ({
          id: project.id,
          label: project.name,
        })),
        ...(selectedIds.some((id) => itemById.get(id)?.project)
          ? [
              {
                id: SESSION_BULK_NO_PROJECT_OPTION_ID,
                label: SESSION_BULK_NO_PROJECT_OPTION_LABEL,
                content: (
                  <span className={SESSION_BULK_NO_PROJECT_OPTION_CLASS_NAME}>
                    {SESSION_BULK_NO_PROJECT_OPTION_LABEL}
                  </span>
                ),
              },
            ]
          : []),
      ],
      failureLabel: (option) =>
        option.id === SESSION_BULK_NO_PROJECT_OPTION_ID
          ? SESSION_BULK_NO_PROJECT_OPTION_LABEL
          : undefined,
      onApply: async (rowIds, option) => {
        const removesProject = option.id === SESSION_BULK_NO_PROJECT_OPTION_ID;
        const execution = await entry.execute(
          removesProject ? null : option.id
        );
        const outcome = batchMutationSelectionOutcome(
          execution.results,
          rowIds
        );
        invalidate(outcome.appliedIds);
        const removedProjects = removesProject
          ? confirmedProjectRemovals(
              execution.results,
              outcome.appliedIds,
              itemById
            )
          : null;
        const previousProjects = new Map<string | null, string[]>();
        for (const id of outcome.appliedIds) {
          const previous = removedProjects
            ? removedProjects.get(id)
            : (itemById.get(id)?.project?.id ?? null);
          if (previous === undefined) {
            continue;
          }
          previousProjects.set(previous, [
            ...(previousProjects.get(previous) ?? []),
            id,
          ]);
        }
        const restoreProject = async (
          projectId: string | null,
          sessionIds: string[]
        ) => {
          const response = await post(
            `${BatchMutationRoute.AgentSessionsAssign}/v2`,
            {
              sessionIds,
              field: AgentSessionBulkAssignField.Project,
              value: projectId,
            }
          );
          const restored = batchMutationSelectionOutcome(
            response.results,
            sessionIds
          );
          invalidate(restored.appliedIds);
          if (restored.failedIds.length > 0) {
            throw new Error("Session project restore was refused");
          }
        };
        return {
          succeededIds: outcome.appliedIds,
          failedIds: outcome.failedIds,
          ...(removedProjects && {
            appliedMessage: sessionsProjectRemovedMessage(removedProjects.size),
          }),
          undo: async () => {
            let restoreFailed = false;
            for (const [projectId, sessionIds] of previousProjects) {
              try {
                await restoreProject(projectId, sessionIds);
              } catch (error) {
                if (!removesProject) {
                  throw error;
                }
                restoreFailed = true;
              }
            }
            if (
              restoreFailed ||
              (removedProjects &&
                [...removedProjects.values()].includes(undefined))
            ) {
              throw new Error("Session project restore was incomplete");
            }
          },
        };
      },
    },
    icon: <MoveToProjectBulkActionIcon />,
    id: ArtifactBulkAction.ChangeProject,
    label: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
  });
}

function sessionPriorityTargets(
  rows: readonly SessionTableRow[],
  source: AgentSessionsDataSource
): BulkPriorityRowTarget[] {
  return rows.flatMap((row) =>
    row.priority !== undefined &&
    agentSessionSourceSupports(
      source,
      row.id,
      AgentSessionCapability.UpdatePriority
    )
      ? [{ id: row.id, artifactId: row.id, priority: row.priority }]
      : []
  );
}

function sessionPriorityWrite(
  selectedRows: readonly SessionTableRow[],
  source: AgentSessionsDataSource | null,
  mutation: ArtifactPriorityMutation | null,
  batch: {
    batchPending: boolean;
    invalidate: (ids: readonly string[]) => void;
    setBatchPending: (pending: boolean) => void;
  }
): {
  priority: ReturnType<typeof bulkPriorityRowWrite> | undefined;
  priorityIds: ReadonlySet<string>;
} {
  if (!(mutation && source)) {
    return { priority: undefined, priorityIds: new Set() };
  }
  const targets = sessionPriorityTargets(selectedRows, source);
  const bulkUpdatePriority = source.bulkUpdatePriority?.bind(source);
  return {
    priority: bulkPriorityRowWrite({
      ...(bulkUpdatePriority
        ? {
            batch: async (selected, value) => {
              batch.setBatchPending(true);
              try {
                const response = await bulkUpdatePriority({
                  ids: selected.map((target) => target.artifactId),
                  priority: value,
                  expectedPriorityById: Object.fromEntries(
                    selected.map((target) => [
                      target.artifactId,
                      target.priority,
                    ])
                  ),
                });
                batch.invalidate(
                  batchMutationSelectionOutcome(
                    response.results,
                    selected.map((target) => target.id)
                  ).appliedIds
                );
                return response;
              } finally {
                batch.setBatchPending(false);
              }
            },
          }
        : {}),
      isPending: mutation.isPending || batch.batchPending,
      targets,
      write: mutation.mutateAsync,
    }),
    priorityIds: new Set(targets.map((target) => target.id)),
  };
}

const SESSION_BULK_NO_PROJECT_OPTION_ID = "no-project";
const SESSION_BULK_NO_PROJECT_OPTION_LABEL = "Remove project";

const SESSION_BULK_NO_PROJECT_OPTION_CLASS_NAME =
  "text-muted-foreground group-hover:text-foreground group-focus:text-foreground";

function sessionsProjectRemovedMessage(count: number): string | null {
  return count > 0
    ? `Project removed from ${count} ${pluralize(SESSIONS_NOUN, count)}`
    : null;
}

function confirmedProjectRemovals(
  results: readonly BatchItemResult[],
  appliedIds: readonly string[],
  itemById: ReadonlyMap<string, AgentSessionListItem>
): Map<string, string | undefined> {
  const selected = new Set(appliedIds);
  const removals = new Map<string, string | undefined>();
  for (const result of batchMutationResponseSchema.parse({ results }).results) {
    if (
      !selected.has(result.id) ||
      result.status !== BATCH_ITEM_APPLIED_STATUS
    ) {
      continue;
    }
    if ("outcome" in result) {
      if (result.outcome === BatchItemAppliedOutcome.Removed) {
        removals.set(result.id, result.priorProjectId);
      }
      continue;
    }
    const listedProjectId = itemById.get(result.id)?.project?.id;
    if (listedProjectId) {
      removals.set(result.id, listedProjectId);
    }
  }
  return removals;
}
