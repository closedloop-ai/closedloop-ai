import type { z } from "zod";
import type { ApiKeyScope } from "./api-key.ts";
import { BATCH_MUTATION_ENTITY_LIMIT } from "./batch-mutation-limits.ts";
import type { JsonValue } from "./common.ts";

export const UndoMutationKind = {
  ArtifactStatusChange: "artifact_status_change",
  ArtifactPriorityChange: "artifact_priority_change",
  ArtifactAssigneeChange: "artifact_assignee_change",
  ArtifactTagApply: "artifact_tag_apply",
  ArtifactTagRemove: "artifact_tag_remove",
  ArtifactBulkStatusChange: "artifact_bulk_status_change",
  ArtifactBulkTagApply: "artifact_bulk_tag_apply",
  ArtifactBulkTagRemove: "artifact_bulk_tag_remove",
  ArtifactBulkDelete: "artifact_bulk_delete",
  ArtifactMerge: "artifact_merge",
  ArtifactFavoriteChange: "artifact_favorite_change",
  ArtifactProjectChange: "artifact_project_change",
  ProjectStatusChange: "project_status_change",
  ProjectPriorityChange: "project_priority_change",
  ProjectAssigneeChange: "project_assignee_change",
  ProjectFavoriteChange: "project_favorite_change",
  SessionPriorityChange: "session_priority_change",
  BranchPriorityChange: "branch_priority_change",
} as const;
export type UndoMutationKind =
  (typeof UndoMutationKind)[keyof typeof UndoMutationKind];

export const UndoEntityType = {
  Artifact: "ARTIFACT",
  Project: "PROJECT",
} as const;
export type UndoEntityType =
  (typeof UndoEntityType)[keyof typeof UndoEntityType];

export const UndoApiMethod = {
  Post: "POST",
  Put: "PUT",
  Delete: "DELETE",
  Patch: "PATCH",
} as const;
export type UndoApiMethod = (typeof UndoApiMethod)[keyof typeof UndoApiMethod];

export type UndoEntityRef = {
  type: UndoEntityType;
  ids: readonly string[];
};

export type UndoCommandValue = string | boolean | null;

export type UndoApiCall = {
  method: UndoApiMethod;
  path: string;
  requiredScope: ApiKeyScope;
  body?: Readonly<Record<string, JsonValue>>;
};

export type UndoCommandContext = {
  entity: UndoEntityRef;
  priorValue: Readonly<Record<string, UndoCommandValue>>;
  newValue: Readonly<Record<string, UndoCommandValue>>;
  subject?: { id: string; label: string };
  forwardChangedIds?: readonly string[];
  forwardTransactionId?: string;
};

export type UndoableCommand = {
  kind: UndoMutationKind;
  undoable: true;
  entityType: UndoEntityType;
  valueSchema: z.ZodType<UndoCommandValue>;
  label: (context: UndoCommandContext) => string;
  forward: (context: UndoCommandContext) => readonly UndoApiCall[];
  inverse: (context: UndoCommandContext) => readonly UndoApiCall[];
};

export type NonUndoableCommand = {
  kind: UndoMutationKind;
  undoable: false;
  reason: string;
};

export type UndoRegistryEntry = UndoableCommand | NonUndoableCommand;

export function isUndoableCommand(
  entry: UndoRegistryEntry
): entry is UndoableCommand {
  return entry.undoable;
}

export function requireCommandValue(
  values: Readonly<Record<string, UndoCommandValue>>,
  entityId: string,
  kind: UndoMutationKind
): UndoCommandValue {
  if (!Object.hasOwn(values, entityId)) {
    throw new UndoCommandRefusalError(
      `undo command ${kind}: no captured value for entity ${entityId}`
    );
  }
  return values[entityId];
}

export function requireStringValue(
  values: Readonly<Record<string, UndoCommandValue>>,
  entityId: string,
  kind: UndoMutationKind
): string {
  const value = requireCommandValue(values, entityId, kind);
  if (typeof value !== "string") {
    throw new Error(
      `undo command ${kind}: expected a string value for entity ${entityId}`
    );
  }
  return value;
}

export function requireNullableStringValue(
  values: Readonly<Record<string, UndoCommandValue>>,
  entityId: string,
  kind: UndoMutationKind
): string | null {
  const value = requireCommandValue(values, entityId, kind);
  if (value !== null && typeof value !== "string") {
    throw new Error(
      `undo command ${kind}: expected a string or null value for entity ${entityId}`
    );
  }
  return value;
}

export function requireSubject(
  context: UndoCommandContext,
  kind: string
): {
  id: string;
  label: string;
} {
  if (!context.subject) {
    throw new Error(`undo command ${kind}: requires a subject (tag) identity`);
  }
  return context.subject;
}

export function requireEntityIds(
  context: UndoCommandContext
): readonly string[] {
  if (context.entity.ids.length === 0) {
    throw new Error(
      `undo command ${context.entity.type}: no entity ids were captured`
    );
  }
  return context.entity.ids;
}

export function requireBatchableEntityIds(
  context: UndoCommandContext,
  kind: UndoMutationKind
): readonly string[] {
  const entityIds = requireEntityIds(context);
  if (entityIds.length > BATCH_MUTATION_ENTITY_LIMIT) {
    throw new UndoCommandRefusalError(
      `undo command ${kind}: ${entityIds.length} entities exceeds the ${BATCH_MUTATION_ENTITY_LIMIT}-entity batch limit`
    );
  }
  return entityIds;
}

export function requireForwardChangedIds(
  context: UndoCommandContext,
  kind: UndoMutationKind
): readonly string[] {
  const changed = context.forwardChangedIds;
  if (changed === undefined) {
    throw new Error(
      `undo command ${kind}: the forward result was not captured, so which entities it changed is unknown`
    );
  }
  const targeted = new Set(requireEntityIds(context));
  const stray = changed.filter((entityId) => !targeted.has(entityId));
  if (stray.length > 0) {
    throw new Error(
      `undo command ${kind}: forward reported changing entities it never targeted: ${stray.join(", ")}`
    );
  }
  return changed;
}

export function requireUniformStringValue(
  values: Readonly<Record<string, UndoCommandValue>>,
  entityIds: readonly string[],
  kind: UndoMutationKind
): string {
  const [firstId, ...restIds] = entityIds;
  const shared = requireStringValue(values, firstId, kind);
  for (const entityId of restIds) {
    const value = requireStringValue(values, entityId, kind);
    if (value !== shared) {
      throw new Error(
        `undo command ${kind}: a batch call needs one shared value, but entity ${firstId} captured ${shared} and entity ${entityId} captured ${value}`
      );
    }
  }
  return shared;
}

export type UndoOfTransactionBody = Readonly<{
  undoOfTransactionId?: string;
}>;

export function undoOfTransactionBody(
  context: UndoCommandContext
): UndoOfTransactionBody {
  const { forwardTransactionId } = context;
  if (forwardTransactionId === undefined) {
    return {};
  }
  return { undoOfTransactionId: forwardTransactionId };
}

export class UndoCommandRefusalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UndoCommandRefusalError";
  }
}
