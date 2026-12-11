import { z } from "zod";
import { ApiKeyScope } from "./api-key.ts";
import {
  ARTIFACT_BULK_ACTION_SCOPE,
  ArtifactBulkAction,
} from "./artifact-bulk-action.ts";
import { BatchMutationRoute } from "./batch-mutation-routes.ts";
import { Priority } from "./common.ts";
import { DocumentStatus, IssueStatus } from "./document.ts";
import { ProjectStatus } from "./project.ts";
import { TagEntityType } from "./tag.ts";
import {
  requireBatchableEntityIds,
  requireCommandValue,
  requireEntityIds,
  requireForwardChangedIds,
  requireNullableStringValue,
  requireStringValue,
  requireSubject,
  requireUniformStringValue,
  type UndoApiCall,
  UndoApiMethod,
  type UndoableCommand,
  type UndoCommandContext,
  type UndoCommandValue,
  UndoEntityType,
  UndoMutationKind,
  type UndoRegistryEntry,
  undoOfTransactionBody,
} from "./undo-command.ts";

const statusValueSchema: z.ZodType<UndoCommandValue> = z.enum([
  ...Object.values(DocumentStatus),
  ...Object.values(IssueStatus),
]);
const priorityValueSchema: z.ZodType<UndoCommandValue> = z
  .enum(Object.values(Priority))
  .nullable();
const assigneeValueSchema: z.ZodType<UndoCommandValue> = z.uuid().nullable();
const tagMembershipValueSchema: z.ZodType<UndoCommandValue> = z.boolean();

function countedItems(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

function artifactFieldCalls(
  context: UndoCommandContext,
  field: string,
  read: (entityId: string) => UndoCommandValue,
  expected?: { field: string; read: (entityId: string) => UndoCommandValue }
): readonly UndoApiCall[] {
  return requireEntityIds(context).map((entityId) => ({
    method: UndoApiMethod.Put,
    path: `/documents/${entityId}`,
    requiredScope: ApiKeyScope.Write,
    body: {
      [field]: read(entityId),
      ...(expected ? { [expected.field]: expected.read(entityId) } : {}),
    },
  }));
}

function entityTagApplyCall(
  context: UndoCommandContext,
  kind: UndoMutationKind,
  entityId: string
): UndoApiCall {
  const subject = requireSubject(context, kind);
  return {
    method: UndoApiMethod.Post,
    path: "/entity-tags",
    requiredScope: ApiKeyScope.Write,
    body: {
      tagId: subject.id,
      entityType: TagEntityType.Artifact,
      entityId,
    },
  };
}

function entityTagRemoveCall(
  context: UndoCommandContext,
  kind: UndoMutationKind,
  entityId: string
): UndoApiCall {
  const subject = requireSubject(context, kind);
  const query = new URLSearchParams({
    tagId: subject.id,
    entityType: TagEntityType.Artifact,
    entityId,
  });
  return {
    method: UndoApiMethod.Delete,
    path: `/entity-tags?${query.toString()}`,
    requiredScope: ApiKeyScope.Delete,
  };
}

function batchTagCall(
  context: UndoCommandContext,
  kind: UndoMutationKind,
  path: string,
  requiredScope: ApiKeyScope,
  entityIds: readonly string[]
): readonly UndoApiCall[] {
  if (entityIds.length === 0) {
    return [];
  }
  return [
    {
      method: UndoApiMethod.Post,
      path,
      requiredScope,
      body: {
        tagId: requireSubject(context, kind).id,
        entityType: TagEntityType.Artifact,
        entityIds: [...entityIds],
      },
    },
  ];
}

function bulkStatusInverseCalls(
  context: UndoCommandContext
): readonly UndoApiCall[] {
  const byPriorStatus = new Map<string, string[]>();
  const entityIds = requireBatchableEntityIds(
    context,
    UndoMutationKind.ArtifactBulkStatusChange
  );
  for (const entityId of entityIds) {
    const prior = requireStringValue(
      context.priorValue,
      entityId,
      UndoMutationKind.ArtifactBulkStatusChange
    );
    const group = byPriorStatus.get(prior);
    if (group) {
      group.push(entityId);
    } else {
      byPriorStatus.set(prior, [entityId]);
    }
  }
  const undoOf = undoOfTransactionBody(context);
  return [...byPriorStatus].map(([status, documentIds]) => ({
    method: UndoApiMethod.Post,
    path: `${BatchMutationRoute.DocumentsUpdateStatus}/v2`,
    requiredScope: ApiKeyScope.Write,
    body: {
      documentIds,
      status,
      expectedStatusById: Object.fromEntries(
        documentIds.map((entityId) => [
          entityId,
          requireStringValue(
            context.newValue,
            entityId,
            UndoMutationKind.ArtifactBulkStatusChange
          ),
        ])
      ),
      ...undoOf,
    },
  }));
}

const artifactStatusChange: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactStatusChange,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: statusValueSchema,
  label: (context) =>
    `Change status of ${countedItems(context.entity.ids.length)}`,
  forward: (context) =>
    artifactFieldCalls(context, "status", (entityId) =>
      requireStringValue(
        context.newValue,
        entityId,
        UndoMutationKind.ArtifactStatusChange
      )
    ),
  inverse: (context) =>
    artifactFieldCalls(context, "status", (entityId) =>
      requireStringValue(
        context.priorValue,
        entityId,
        UndoMutationKind.ArtifactStatusChange
      )
    ),
};

const artifactPriorityChange: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactPriorityChange,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: priorityValueSchema,
  label: (context) =>
    `Change priority of ${countedItems(context.entity.ids.length)}`,
  forward: (context) =>
    artifactFieldCalls(context, "priority", (entityId) =>
      requireNullableStringValue(
        context.newValue,
        entityId,
        UndoMutationKind.ArtifactPriorityChange
      )
    ),
  inverse: (context) =>
    artifactFieldCalls(
      context,
      "priority",
      (entityId) =>
        requireNullableStringValue(
          context.priorValue,
          entityId,
          UndoMutationKind.ArtifactPriorityChange
        ),
      {
        field: "expectedPriority",
        read: (entityId) =>
          requireNullableStringValue(
            context.newValue,
            entityId,
            UndoMutationKind.ArtifactPriorityChange
          ),
      }
    ),
};

const artifactAssigneeChange: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactAssigneeChange,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: assigneeValueSchema,
  label: (context) =>
    `Change assignee of ${countedItems(context.entity.ids.length)}`,
  forward: (context) =>
    artifactFieldCalls(context, "assigneeId", (entityId) =>
      requireNullableStringValue(
        context.newValue,
        entityId,
        UndoMutationKind.ArtifactAssigneeChange
      )
    ),
  inverse: (context) =>
    artifactFieldCalls(
      context,
      "assigneeId",
      (entityId) =>
        requireNullableStringValue(
          context.priorValue,
          entityId,
          UndoMutationKind.ArtifactAssigneeChange
        ),
      {
        field: "expectedAssigneeId",
        read: (entityId) =>
          requireNullableStringValue(
            context.newValue,
            entityId,
            UndoMutationKind.ArtifactAssigneeChange
          ),
      }
    ),
};

const artifactTagApply: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactTagApply,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: tagMembershipValueSchema,
  label: (context) =>
    `Apply tag "${requireSubject(context, UndoMutationKind.ArtifactTagApply).label}"`,
  forward: (context) =>
    requireEntityIds(context).map((entityId) =>
      entityTagApplyCall(context, UndoMutationKind.ArtifactTagApply, entityId)
    ),
  inverse: (context) =>
    requireForwardChangedIds(context, UndoMutationKind.ArtifactTagApply).map(
      (entityId) =>
        entityTagRemoveCall(
          context,
          UndoMutationKind.ArtifactTagApply,
          entityId
        )
    ),
};

const artifactTagRemove: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactTagRemove,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: tagMembershipValueSchema,
  label: (context) =>
    `Remove tag "${requireSubject(context, UndoMutationKind.ArtifactTagRemove).label}"`,
  forward: (context) =>
    requireEntityIds(context).map((entityId) =>
      entityTagRemoveCall(context, UndoMutationKind.ArtifactTagRemove, entityId)
    ),
  inverse: (context) =>
    requireForwardChangedIds(context, UndoMutationKind.ArtifactTagRemove).map(
      (entityId) =>
        entityTagApplyCall(
          context,
          UndoMutationKind.ArtifactTagRemove,
          entityId
        )
    ),
};

const artifactBulkStatusChange: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactBulkStatusChange,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: statusValueSchema,
  label: (context) =>
    `Change status of ${countedItems(context.entity.ids.length)}`,
  forward: (context) => {
    const entityIds = requireBatchableEntityIds(
      context,
      UndoMutationKind.ArtifactBulkStatusChange
    );
    return [
      {
        method: UndoApiMethod.Post,
        path: "/documents/batch-update-status",
        requiredScope: ApiKeyScope.Write,
        body: {
          documentIds: [...entityIds],
          status: requireUniformStringValue(
            context.newValue,
            entityIds,
            UndoMutationKind.ArtifactBulkStatusChange
          ),
        },
      },
    ];
  },
  inverse: bulkStatusInverseCalls,
};

const artifactBulkTagApply: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactBulkTagApply,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: tagMembershipValueSchema,
  label: (context) =>
    `Apply tag "${requireSubject(context, UndoMutationKind.ArtifactBulkTagApply).label}" to ${countedItems(context.entity.ids.length)}`,
  forward: (context) =>
    batchTagCall(
      context,
      UndoMutationKind.ArtifactBulkTagApply,
      BatchMutationRoute.EntityTags,
      ApiKeyScope.Write,
      requireBatchableEntityIds(context, UndoMutationKind.ArtifactBulkTagApply)
    ),
  inverse: (context) =>
    requireForwardChangedIds(
      context,
      UndoMutationKind.ArtifactBulkTagApply
    ).map((entityId) =>
      entityTagRemoveCall(
        context,
        UndoMutationKind.ArtifactBulkTagApply,
        entityId
      )
    ),
};

const artifactBulkTagRemove: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactBulkTagRemove,
  undoable: true,
  entityType: UndoEntityType.Artifact,
  valueSchema: tagMembershipValueSchema,
  label: (context) =>
    `Remove tag "${requireSubject(context, UndoMutationKind.ArtifactBulkTagRemove).label}" from ${countedItems(context.entity.ids.length)}`,
  forward: (context) =>
    batchTagCall(
      context,
      UndoMutationKind.ArtifactBulkTagRemove,
      `${BatchMutationRoute.EntityTagsRemove}/v2`,
      ARTIFACT_BULK_ACTION_SCOPE[ArtifactBulkAction.RemoveTag],
      requireBatchableEntityIds(context, UndoMutationKind.ArtifactBulkTagRemove)
    ),
  inverse: (context) =>
    batchTagCall(
      context,
      UndoMutationKind.ArtifactBulkTagRemove,
      BatchMutationRoute.EntityTags,
      ApiKeyScope.Write,
      requireForwardChangedIds(context, UndoMutationKind.ArtifactBulkTagRemove)
    ),
};

const artifactBulkDelete: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactBulkDelete,
  undoable: false,
  reason:
    "Deleting an artifact cascades its links, versions and activity rows; apps/api exposes no restore endpoint, so there is no server-side inverse.",
};

const artifactMerge: UndoRegistryEntry = {
  kind: UndoMutationKind.ArtifactMerge,
  undoable: false,
  reason:
    "Merging deletes the secondary artifact and rewrites the primary's content through a generation step; apps/api exposes no un-merge endpoint.",
};

export const UNDO_COMMAND_REGISTRY = {
  [UndoMutationKind.ArtifactStatusChange]: artifactStatusChange,
  [UndoMutationKind.ArtifactPriorityChange]: artifactPriorityChange,
  [UndoMutationKind.ArtifactAssigneeChange]: artifactAssigneeChange,
  [UndoMutationKind.ArtifactTagApply]: artifactTagApply,
  [UndoMutationKind.ArtifactTagRemove]: artifactTagRemove,
  [UndoMutationKind.ArtifactBulkStatusChange]: artifactBulkStatusChange,
  [UndoMutationKind.ArtifactBulkTagApply]: artifactBulkTagApply,
  [UndoMutationKind.ArtifactBulkTagRemove]: artifactBulkTagRemove,
  [UndoMutationKind.ArtifactBulkDelete]: artifactBulkDelete,
  [UndoMutationKind.ArtifactMerge]: artifactMerge,
  [UndoMutationKind.ArtifactFavoriteChange]: favoriteCommand(
    UndoMutationKind.ArtifactFavoriteChange,
    UndoEntityType.Artifact
  ),
  [UndoMutationKind.ProjectFavoriteChange]: favoriteCommand(
    UndoMutationKind.ProjectFavoriteChange,
    UndoEntityType.Project
  ),
  [UndoMutationKind.ProjectStatusChange]: resourceFieldCommand({
    kind: UndoMutationKind.ProjectStatusChange,
    entityType: UndoEntityType.Project,
    path: "/projects",
    field: "status",
    expectedField: "expectedStatus",
    valueSchema: z.enum(Object.values(ProjectStatus)),
    label: artifactStatusChange.label,
  }),
  [UndoMutationKind.ProjectPriorityChange]: resourceFieldCommand({
    kind: UndoMutationKind.ProjectPriorityChange,
    entityType: UndoEntityType.Project,
    path: "/projects",
    field: "priority",
    expectedField: "expectedPriority",
    valueSchema: priorityValueSchema,
    label: artifactPriorityChange.label,
  }),
  [UndoMutationKind.ProjectAssigneeChange]: resourceFieldCommand({
    kind: UndoMutationKind.ProjectAssigneeChange,
    entityType: UndoEntityType.Project,
    path: "/projects",
    field: "assigneeId",
    expectedField: "expectedAssigneeId",
    valueSchema: assigneeValueSchema,
    label: artifactAssigneeChange.label,
  }),
  [UndoMutationKind.SessionPriorityChange]: resourceFieldCommand({
    kind: UndoMutationKind.SessionPriorityChange,
    entityType: UndoEntityType.Artifact,
    path: "/agent-sessions",
    method: UndoApiMethod.Patch,
    field: "priority",
    expectedField: "expectedPriority",
    valueSchema: priorityValueSchema,
    label: artifactPriorityChange.label,
  }),
  [UndoMutationKind.BranchPriorityChange]: resourceFieldCommand({
    kind: UndoMutationKind.BranchPriorityChange,
    entityType: UndoEntityType.Artifact,
    path: "/branches",
    method: UndoApiMethod.Patch,
    field: "priority",
    expectedField: "expectedPriority",
    valueSchema: priorityValueSchema,
    label: artifactPriorityChange.label,
  }),
  [UndoMutationKind.ArtifactProjectChange]: artifactProjectCommand(),
} satisfies Record<UndoMutationKind, UndoRegistryEntry>;

export function undoRegistryEntryFor(
  kind: UndoMutationKind
): UndoRegistryEntry {
  return UNDO_COMMAND_REGISTRY[kind];
}

function resourceFieldCommand(input: {
  kind: UndoMutationKind;
  entityType: UndoEntityType;
  path: string;
  method?: UndoApiMethod;
  field: string;
  expectedField?: string;
  valueSchema: z.ZodType<UndoCommandValue>;
  label: UndoableCommand["label"];
}): UndoableCommand {
  const calls = (
    context: UndoCommandContext,
    values: UndoCommandContext["priorValue"],
    expected: UndoCommandContext["priorValue"]
  ): readonly UndoApiCall[] =>
    requireEntityIds(context).map((id) => ({
      method: input.method ?? UndoApiMethod.Put,
      path: `${input.path}/${encodeURIComponent(id)}`,
      requiredScope: ApiKeyScope.Write,
      body: {
        [input.field]: input.valueSchema.parse(
          requireCommandValue(values, id, input.kind)
        ),
        ...(input.expectedField
          ? {
              [input.expectedField]: input.valueSchema.parse(
                requireCommandValue(expected, id, input.kind)
              ),
            }
          : {}),
      },
    }));
  return {
    kind: input.kind,
    undoable: true,
    entityType: input.entityType,
    valueSchema: input.valueSchema,
    label: input.label,
    forward: (context) => calls(context, context.newValue, context.priorValue),
    inverse: (context) => calls(context, context.priorValue, context.newValue),
  };
}

function favoriteCommand(
  kind: UndoMutationKind,
  entityType: UndoEntityType
): UndoableCommand {
  const favoriteOf = (
    values: UndoCommandContext["priorValue"],
    id: string
  ): boolean => z.boolean().parse(requireCommandValue(values, id, kind));
  const projectCalls = (
    context: UndoCommandContext,
    values: UndoCommandContext["priorValue"]
  ): readonly UndoApiCall[] =>
    requireEntityIds(context).map((id) => {
      const favorite = favoriteOf(values, id);
      return {
        method: favorite ? UndoApiMethod.Post : UndoApiMethod.Delete,
        path: `/projects/${encodeURIComponent(id)}/favorite`,
        requiredScope: favorite ? ApiKeyScope.Write : ApiKeyScope.Delete,
      };
    });
  const artifactCalls = (
    context: UndoCommandContext,
    values: UndoCommandContext["priorValue"]
  ): readonly UndoApiCall[] => {
    const byFavorite = new Map<boolean, string[]>();
    for (const id of requireBatchableEntityIds(context, kind)) {
      const favorite = favoriteOf(values, id);
      const group = byFavorite.get(favorite);
      if (group) {
        group.push(id);
      } else {
        byFavorite.set(favorite, [id]);
      }
    }
    return [...byFavorite].map(([favorite, artifactIds]) => ({
      method: UndoApiMethod.Post,
      path: BatchMutationRoute.ArtifactsFavorites,
      requiredScope: ApiKeyScope.Write,
      body: { artifactIds, favorite },
    }));
  };
  const calls =
    entityType === UndoEntityType.Project ? projectCalls : artifactCalls;
  return {
    kind,
    undoable: true,
    entityType,
    valueSchema: z.boolean(),
    label: () => "Favorite",
    forward: (context) => calls(context, context.newValue),
    inverse: (context) => calls(context, context.priorValue),
  };
}

function artifactProjectCommand(): UndoableCommand {
  const kind = UndoMutationKind.ArtifactProjectChange;
  const calls = (
    context: UndoCommandContext,
    values: UndoCommandContext["priorValue"],
    expected: UndoCommandContext["priorValue"]
  ): readonly UndoApiCall[] => {
    const ids = requireBatchableEntityIds(context, kind);
    const expectedProjectIdById: Record<string, string | null> = {};
    const byTarget = new Map<string | null, string[]>();
    for (const id of ids) {
      expectedProjectIdById[id] = requireNullableStringValue(
        expected,
        id,
        kind
      );
      const target = requireNullableStringValue(values, id, kind);
      const group = byTarget.get(target);
      if (group) {
        group.push(id);
      } else {
        byTarget.set(target, [id]);
      }
    }
    const result: UndoApiCall[] = [];
    for (const [targetProjectId, group] of byTarget) {
      const [artifactId, ...rest] = group;
      result.push({
        method: UndoApiMethod.Post,
        path: BatchMutationRoute.ArtifactLinksMove,
        requiredScope: ApiKeyScope.Write,
        body: {
          artifactId,
          additionalArtifactIds: rest,
          targetProjectId,
          includeDownstream: false,
          expectedProjectIdById: { ...expectedProjectIdById },
        },
      });
      for (const id of group) {
        expectedProjectIdById[id] = targetProjectId;
      }
    }
    return result;
  };
  return {
    kind,
    undoable: true,
    entityType: UndoEntityType.Artifact,
    valueSchema: z.uuid().nullable(),
    label: () => "Move to Project",
    forward: (context) => calls(context, context.newValue, context.priorValue),
    inverse: (context) => calls(context, context.priorValue, context.newValue),
  };
}
