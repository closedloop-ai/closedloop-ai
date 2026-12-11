"use client";

import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import {
  type UndoApiCall,
  type UndoCommandValue,
  UndoEntityType,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import {
  BULK_FAVORITE_FAILED_MESSAGE,
  bulkFavoriteMessage,
  bulkFavoritePartialMessage,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "./bulk-selection-copy";
import {
  bulkFieldUndoContext,
  bulkUndoCalls,
  type RunBulkUndo,
} from "./bulk-undo";
import type { ArtifactBulkActionEntry } from "./registry";

export type RegisteredActionCompletion = {
  success: (applied: number) => string;
  partial: (applied: number, failed: number) => string;
  failure?: string;
  undoKind?: UndoMutationKind;
};

export type RegisteredBulkUndo = {
  run: RunBulkUndo | undefined;
  refresh: (ids: readonly string[]) => unknown;
};

export function fieldCompletion(
  label: string,
  undoKind: UndoMutationKind
): RegisteredActionCompletion {
  return {
    success: (applied) => bulkFieldUpdatedMessage(applied, label),
    partial: (applied, failed) =>
      bulkFieldPartialMessage(applied, failed, label),
    undoKind,
  };
}

export function favoriteCompletion(
  favorite: boolean
): RegisteredActionCompletion {
  return {
    success: (applied) => bulkFavoriteMessage(favorite, applied),
    partial: (applied, failed) =>
      bulkFavoritePartialMessage(favorite, applied, failed),
    failure: BULK_FAVORITE_FAILED_MESSAGE,
    undoKind: UndoMutationKind.ArtifactFavoriteChange,
  };
}

export function registeredUndoCalls(input: {
  entry: ArtifactBulkActionEntry;
  action: ArtifactBulkAction;
  undoKind: UndoMutationKind | undefined;
  appliedIds: readonly string[];
  value: string | boolean | null;
  transactionIds: readonly string[];
}) {
  if (!input.undoKind || input.appliedIds.length === 0) {
    return undefined;
  }
  const byId = new Map(
    (input.entry.partition?.applicableRows ?? []).map((row) => [row.id, row])
  );
  const groups = new Map<UndoMutationKind, string[]>();
  const priorById = new Map<string, UndoCommandValue>();
  for (const id of input.appliedIds) {
    const row = byId.get(id);
    const prior = row?.prior?.[input.action];
    if (!row || prior === undefined) {
      return undefined;
    }
    priorById.set(id, prior);
    const kind = registeredUndoKind(input.action, row.kind, input.undoKind);
    const ids = groups.get(kind) ?? [];
    ids.push(id);
    groups.set(kind, ids);
  }
  const calls: UndoApiCall[] = [];
  for (const [kind, appliedIds] of groups) {
    const context = bulkFieldUndoContext({
      appliedIds,
      priorById,
      value: input.value,
      transactionIds: groups.size === 1 ? input.transactionIds : [],
      entityType:
        byId.get(appliedIds[0])?.kind === ArtifactBulkKind.Project
          ? UndoEntityType.Project
          : UndoEntityType.Artifact,
    });
    if (context) {
      const inverse = bulkUndoCalls(kind, context);
      if (!inverse) {
        return undefined;
      }
      calls.push(...inverse);
    }
  }
  return calls.length > 0 ? calls : undefined;
}

function registeredUndoKind(
  action: ArtifactBulkAction,
  kind: ArtifactBulkKind,
  fallback: UndoMutationKind
): UndoMutationKind {
  if (kind === ArtifactBulkKind.Project) {
    if (action === ArtifactBulkAction.ChangeStatus) {
      return UndoMutationKind.ProjectStatusChange;
    }
    if (action === ArtifactBulkAction.ChangePriority) {
      return UndoMutationKind.ProjectPriorityChange;
    }
    if (action === ArtifactBulkAction.ChangeOwner) {
      return UndoMutationKind.ProjectAssigneeChange;
    }
    if (action === ArtifactBulkAction.ChangeFavorite) {
      return UndoMutationKind.ProjectFavoriteChange;
    }
  }
  if (action === ArtifactBulkAction.ChangePriority) {
    if (kind === ArtifactBulkKind.Session) {
      return UndoMutationKind.SessionPriorityChange;
    }
    if (kind === ArtifactBulkKind.Branch) {
      return UndoMutationKind.BranchPriorityChange;
    }
  }
  return fallback;
}
