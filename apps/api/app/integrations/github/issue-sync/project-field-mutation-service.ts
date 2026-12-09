import { isDeepStrictEqual } from "node:util";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubProjectFieldMirror,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import { z } from "zod";
import { ENUM_OPTION_UPDATE_TX_OPTIONS } from "@/app/custom-fields/enum-options-service";
import { customFieldsService } from "@/app/custom-fields/service";
import {
  sourceVisibleIssueMirrorWhere,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import { parseJsonObject } from "@/lib/json-schema";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  claimGenerationFence,
  claimLeaseFence,
  holdClaim,
} from "./claim-fence";
import { readContext } from "./project-field-context";
import { conflictKey, persistConflicts } from "./project-field-items";
import {
  nativeFieldValueToProvider,
  nativeProjectFieldDefinition,
  type ProjectFieldDefinition,
  storedNativeFieldValue,
} from "./project-field-values";
import { githubProjectMutationService } from "./project-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export const NativeFieldAction = {
  Definition: "definition",
  Value: "value",
  Values: "values",
} as const;
export type NativeFieldAction =
  (typeof NativeFieldAction)[keyof typeof NativeFieldAction];
const requestSchema = z.object({
  projectMirrorId: z.uuid(),
  customFieldId: z.uuid(),
  action: z.enum(NativeFieldAction),
  artifactId: z.uuid().optional(),
  afterId: z.uuid().optional(),
  metadataBaseline: z.json().optional(),
  backfill: z.boolean().default(false),
  providerFieldId: z.string().min(1).optional(),
});
export const githubNativeProjectFieldService = {
  async recordDefinitionWrite<T>(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    record?: RecordWriteInTransaction<T>
  ): Promise<RecordWriteInTransaction<T> | undefined> {
    if (!(await hasDefinitionMappings(organizationId, customFieldId))) {
      return record;
    }
    return async (tx, outcome) => {
      await record?.(tx, outcome);
      const field = await tx.customField.findFirst({
        where: { id: customFieldId, organizationId },
        select: { id: true },
      });
      if (!field) {
        await tx.gitHubProjectFieldMirror.updateMany({
          where: { customFieldId, projectMirror: { organizationId } },
          data: { deletedAt: new Date() },
        });
      }
      await this.enqueueDefinition(organizationId, actorId, customFieldId);
    };
  },
  enqueueDefinition(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    metadataBaseline?: ProjectFieldDefinition
  ) {
    return enqueueMappings(organizationId, actorId, {
      customFieldId,
      action: NativeFieldAction.Definition,
      ...(metadataBaseline ? { metadataBaseline } : {}),
    });
  },
  enqueueValue(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    artifactId: string
  ) {
    return enqueueMappings(organizationId, actorId, {
      customFieldId,
      artifactId,
      action: NativeFieldAction.Value,
    });
  },
  enqueueExistingValues(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    projectMirrorId?: string,
    providerFieldId?: string
  ) {
    if (projectMirrorId && providerFieldId) {
      return enqueueOne(
        organizationId,
        actorId,
        {
          customFieldId,
          projectMirrorId,
          providerFieldId,
          action: NativeFieldAction.Values,
        },
        true
      );
    }
    return enqueueMappings(organizationId, actorId, {
      customFieldId,
      action: NativeFieldAction.Values,
    });
  },
  enqueueAttach(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    projectId: string
  ) {
    return withDb.tx(async (db) => {
      const project = await db.gitHubProjectMirror.findFirst({
        where: {
          organizationId,
          projectId,
          project: { is: sourceVisibleProjectWhere(organizationId) },
        },
        select: { id: true },
      });
      if (!project) {
        return;
      }
      await db.gitHubProjectFieldMirror.updateMany({
        where: {
          projectMirrorId: project.id,
          customFieldId,
          projectMirror: { organizationId },
        },
        data: { deletedAt: null },
      });
      await enqueueOne(organizationId, actorId, {
        projectMirrorId: project.id,
        customFieldId,
        action: NativeFieldAction.Definition,
      });
    });
  },
  enqueueDetach(
    organizationId: string,
    actorId: string,
    customFieldId: string,
    projectId: string
  ) {
    return withDb.tx(async (db) => {
      const project = await db.gitHubProjectMirror.findFirst({
        where: {
          organizationId,
          projectId,
          project: { is: sourceVisibleProjectWhere(organizationId) },
        },
        select: { id: true },
      });
      if (!project) {
        return;
      }
      await db.gitHubProjectFieldMirror.updateMany({
        where: {
          projectMirrorId: project.id,
          customFieldId,
          projectMirror: { organizationId },
        },
        data: { deletedAt: new Date() },
      });
      await enqueueOne(organizationId, actorId, {
        projectMirrorId: project.id,
        customFieldId,
        action: NativeFieldAction.Definition,
      });
    });
  },
  execute(claim: GitHubSyncRequest) {
    return withDb.tx(async (db) => {
      const input = requestSchema.parse(claim.payload);
      const sourceProject = await db.gitHubProjectMirror.findFirst({
        where: {
          id: input.projectMirrorId,
          organizationId: claim.organizationId,
          organization: { githubIssueSyncConfig: { enabled: true } },
          installation: {
            organizationId: claim.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { nodeId: true },
      });
      if (sourceProject) {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${claim.organizationId}:${sourceProject.nodeId}`}, 0::bigint))`;
      }
      if (!(await holdClaim(db, claim, claimLeaseFence))) {
        return;
      }
      const actor = claim.actorId
        ? await db.user.findFirst({
            where: {
              id: claim.actorId,
              organizationId: claim.organizationId,
              active: true,
            },
            select: { id: true },
          })
        : null;
      if (!actor) {
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.PublicationPermissionRequired,
          300
        );
        return;
      }
      await executeCurrentIntent(claim);
    }, ENUM_OPTION_UPDATE_TX_OPTIONS);
  },
};

async function enqueueMappings(
  organizationId: string,
  actorId: string,
  input: {
    customFieldId: string;
    artifactId?: string;
    action: NativeFieldAction;
    metadataBaseline?: ProjectFieldDefinition;
  }
) {
  const mappings = await readMappedProjectMirrors(
    organizationId,
    input.customFieldId
  );
  for (const mapping of mappings) {
    await enqueueOne(organizationId, actorId, {
      ...input,
      projectMirrorId: mapping.projectMirrorId,
    });
  }
}

async function enqueueOne(
  organizationId: string,
  actorId: string,
  input: z.input<typeof requestSchema>,
  preserveExisting = false
) {
  const enqueue = preserveExisting
    ? githubSyncRequestQueue.enqueue
    : githubSyncRequestQueue.enqueueLatest;
  const request = await enqueue(organizationId, {
    subjectKey: `native-field:${input.projectMirrorId}:${input.customFieldId}`,
    operationKey: `native-field:${input.projectMirrorId}:${input.customFieldId}:${input.artifactId ?? input.action}${input.providerFieldId ? `:${input.providerFieldId}` : ""}`,
    kind: GitHubSyncWorkKind.NativeFieldMutation,
    actorId,
    payload: JSON.parse(JSON.stringify(input)),
  });
  await withDb((db) =>
    db.gitHubProjectMirror.updateMany({
      where: {
        id: input.projectMirrorId,
        organizationId,
        state: { not: GitHubIssueSyncState.Conflict },
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      data: { state: GitHubIssueSyncState.Pending },
    })
  );
  return request;
}

async function publishDefinition(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>,
  project: { id: string; projectId: string; conflict: unknown },
  mapping: GitHubProjectFieldMirror | null,
  field: Awaited<ReturnType<typeof customFieldsService.findById>>
) {
  const conflict = parseJsonObject(project.conflict) ?? {};
  if (
    mapping &&
    Object.hasOwn(conflict, `customField:${mapping.providerFieldId}`)
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldConflict,
      300
    );
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  if (!field) {
    await publishDeletedDefinition(claim, project, mapping);
    return;
  }
  const attached = await withDb((db) =>
    db.customFieldSetting.findFirst({
      where: {
        organizationId: claim.organizationId,
        customFieldId: field.id,
        entityType: CustomFieldEntityType.Project,
        entityId: project.projectId,
      },
      select: { id: true },
    })
  );
  if (!attached) {
    if (mapping) {
      await publishDeletedDefinition(claim, project, {
        ...mapping,
        deletedAt: mapping.deletedAt ?? new Date(),
      });
    } else {
      await githubSyncRequestQueue.settle(claim);
    }
    return;
  }
  const definition = nativeProjectFieldDefinition(
    field,
    mapping?.namePrefix ?? "",
    mapping?.enumOptionIds ?? {},
    input.metadataBaseline ?? mapping?.confirmedDefinition ?? {}
  );
  if (!definition.ok) {
    await handleUnrepresentableDefinition(
      claim,
      project.id,
      mapping,
      field,
      definition.error
    );
    return;
  }
  if (
    await nativeCreationPending(
      claim.organizationId,
      project.projectId,
      field.id
    )
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldDefinitionPending,
      5
    );
    return;
  }
  const create = !mapping || mapping.confirmedDefinition === null;
  if (
    create &&
    (await hasDefinitionWork(claim.organizationId, project.id, field.id))
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldDefinitionPending,
      5
    );
    return;
  }
  const command = nativeDefinitionCommand(
    project.projectId,
    field.id,
    mapping,
    definition.value
  );
  const result = await githubProjectMutationService.enqueueCommand(
    claim.organizationId,
    claim.actorId ?? "",
    command
  );
  if (!result.ok) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldPublicationDenied,
      300
    );
    return;
  }
  await githubSyncRequestQueue.settle(claim);
}

async function currentItemIds(organizationId: string, projectMirrorId: string) {
  const rows = await withDb(
    (db) =>
      db.$queryRaw<
        { itemIds: unknown }[]
      >`SELECT jsonb_path_query_array(source, '$.items.nodes[*].id') AS "itemIds" FROM github_project_mirrors WHERE id=${projectMirrorId}::uuid AND organization_id=${organizationId}::uuid`
  );
  return z.array(z.string()).parse(rows[0]?.itemIds ?? []);
}

async function hasDefinitionWork(
  organizationId: string,
  projectMirrorId: string,
  customFieldId: string
) {
  const rows = await withDb((db) =>
    db.gitHubSyncRequest.findMany({
      where: {
        organizationId,
        OR: [
          {
            kind: GitHubSyncWorkKind.ProjectFields,
            payload: { path: ["projectMirrorId"], equals: projectMirrorId },
          },
          {
            kind: GitHubSyncWorkKind.PublishProject,
            payload: {
              path: ["command", "nativeFieldId"],
              equals: customFieldId,
            },
          },
        ],
      },
      select: { id: true },
      take: 1,
    })
  );
  return rows.length > 0;
}

export function creationConfiguration(
  configuration: ProjectFieldDefinition["configuration"]
) {
  return {
    ...configuration,
    ...(configuration.singleSelectOptions
      ? {
          singleSelectOptions: configuration.singleSelectOptions.map(
            ({ id: _id, ...option }) => option
          ),
        }
      : {}),
    ...(configuration.multiSelectOptions
      ? {
          multiSelectOptions: configuration.multiSelectOptions.map(
            ({ id: _id, ...option }) => option
          ),
        }
      : {}),
  };
}

async function enqueueValuePage(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>
) {
  const rows = await withDb((db) =>
    db.customFieldValue.findMany({
      where: {
        organizationId: claim.organizationId,
        customFieldId: input.customFieldId,
        entityType: CustomFieldEntityType.Document,
        ...(input.afterId ? { id: { gt: input.afterId } } : {}),
      },
      orderBy: { id: "asc" },
      take: nativeFieldValueBatchSize,
      select: { id: true, entityId: true },
    })
  );
  for (const row of rows) {
    await enqueueOne(
      claim.organizationId,
      claim.actorId ?? "",
      {
        projectMirrorId: input.projectMirrorId,
        customFieldId: input.customFieldId,
        action: NativeFieldAction.Value,
        artifactId: row.entityId,
        backfill: true,
        ...(input.providerFieldId
          ? { providerFieldId: input.providerFieldId }
          : {}),
      },
      true
    );
  }
  if (rows.length === nativeFieldValueBatchSize) {
    await withDb((db) =>
      db.gitHubSyncRequest.updateMany({
        where: claimGenerationFence(claim),
        data: {
          payload: { ...input, afterId: rows.at(-1)?.id },
          claimedAt: null,
          nextAttemptAt: new Date(),
        },
      })
    );
  } else {
    await githubSyncRequestQueue.settle(claim);
  }
}

async function publishDeletedDefinition(
  claim: GitHubSyncRequest,
  project: { projectId: string },
  mapping: GitHubProjectFieldMirror | null
) {
  if (!mapping?.deletedAt) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.NativeFieldUnavailable,
      300
    );
    return;
  }
  const result = await githubProjectMutationService.enqueueCommand(
    claim.organizationId,
    claim.actorId ?? "",
    {
      kind: GitHubProjectCommandKind.DeleteField,
      projectId: project.projectId,
      fieldId: mapping.providerFieldId,
    }
  );
  if (result.ok) {
    await githubSyncRequestQueue.settle(claim);
  } else {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldPublicationDenied,
      300
    );
  }
  return;
}

async function executeCurrentIntent(claim: GitHubSyncRequest) {
  const input = requestSchema.parse(claim.payload);
  if (!claim.actorId) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.PublicationPermissionRequired,
      300
    );
    return;
  }
  const project = await withDb((db) =>
    db.gitHubProjectMirror.findFirst({
      where: {
        id: input.projectMirrorId,
        organizationId: claim.organizationId,
        organization: { githubIssueSyncConfig: { enabled: true } },
        installation: {
          organizationId: claim.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true, projectId: true, nodeId: true, conflict: true },
    })
  );
  if (!project) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.ProjectMappingUnavailable,
      300
    );
    return;
  }
  const mapping = await withDb((db) =>
    db.gitHubProjectFieldMirror.findFirst({
      where: {
        projectMirrorId: project.id,
        customFieldId: input.customFieldId,
        projectMirror: {
          organizationId: claim.organizationId,
          installation: {
            organizationId: claim.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
      },
      orderBy: [{ deletedAt: { sort: "asc", nulls: "first" } }, { id: "desc" }],
    })
  );
  if (
    input.providerFieldId &&
    mapping?.providerFieldId !== input.providerFieldId
  ) {
    await githubSyncRequestQueue.settle(claim);
    return;
  }
  if (input.action === NativeFieldAction.Values) {
    if (!mapping || mapping.deletedAt) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    await enqueueValuePage(claim, input);
    return;
  }
  const field = await customFieldsService.findById(
    input.customFieldId,
    claim.organizationId
  );
  if (input.action === NativeFieldAction.Definition) {
    await publishDefinition(claim, input, project, mapping, field);
    return;
  }
  if (!(mapping && field && input.artifactId)) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.NativeFieldMappingRequired,
      5
    );
    return;
  }
  await publishNativeValue(
    claim,
    input,
    project,
    mapping,
    field,
    input.artifactId,
    claim.actorId
  );
}

function nativeCreationPending(
  organizationId: string,
  projectId: string,
  customFieldId: string
) {
  return withDb((db) =>
    db.gitHubSyncRequest.findFirst({
      where: {
        organizationId,
        kind: GitHubSyncWorkKind.PublishProject,
        AND: [
          {
            payload: {
              path: ["command", "kind"],
              equals: GitHubProjectCommandKind.CreateField,
            },
          },
          { payload: { path: ["command", "projectId"], equals: projectId } },
          {
            payload: {
              path: ["command", "nativeFieldId"],
              equals: customFieldId,
            },
          },
        ],
      },
      select: { id: true },
    })
  );
}
function pendingValueCommand(
  organizationId: string,
  projectId: string,
  fieldId: string,
  itemId: string
) {
  return withDb((db) =>
    db.gitHubSyncRequest.findFirst({
      where: {
        organizationId,
        kind: GitHubSyncWorkKind.PublishProject,
        AND: [
          { payload: { path: ["command", "projectId"], equals: projectId } },
          { payload: { path: ["command", "fieldId"], equals: fieldId } },
          { payload: { path: ["command", "itemId"], equals: itemId } },
        ],
      },
      select: { id: true },
    })
  );
}

function nativeDefinitionCommand(
  projectId: string,
  customFieldId: string,
  mapping: GitHubProjectFieldMirror | null,
  definition: ProjectFieldDefinition
): GitHubProjectCommand {
  if (!mapping || mapping.confirmedDefinition === null) {
    return {
      kind: GitHubProjectCommandKind.CreateField,
      projectId,
      nativeFieldId: customFieldId,
      ...definition,
      configuration: creationConfiguration(definition.configuration),
    };
  }
  return {
    kind: GitHubProjectCommandKind.UpdateField,
    projectId,
    fieldId: mapping.providerFieldId,
    name: definition.name,
    configuration: definition.configuration,
  };
}

async function publishNativeValue(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>,
  project: { id: string; projectId: string; nodeId: string; conflict: unknown },
  mapping: GitHubProjectFieldMirror,
  field: NonNullable<Awaited<ReturnType<typeof customFieldsService.findById>>>,
  artifactId: string,
  actorId: string
) {
  if (mapping.deletedAt) {
    await githubSyncRequestQueue.settle(claim);
    return;
  }
  const items = await currentItemIds(claim.organizationId, project.id);
  const identities = parseJsonObject(mapping.itemArtifactIds) ?? {};
  const itemId = items.find((id) => identities[id] === artifactId);
  if (!itemId) {
    await awaitProjectMembership(claim, artifactId, project);
    return;
  }
  const conflicts = parseJsonObject(project.conflict) ?? {};
  if (
    Object.hasOwn(conflicts, `customField:${mapping.providerFieldId}`) ||
    Object.hasOwn(conflicts, `customField:${mapping.providerFieldId}:${itemId}`)
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldConflict,
      300
    );
    return;
  }
  const issue = await withDb((db) =>
    db.gitHubIssueMirror.findFirst({
      where: {
        artifactId,
        ...sourceVisibleIssueMirrorWhere(claim.organizationId),
      },
      select: { id: true },
    })
  );
  if (!issue) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.IssueMappingRequired,
      300
    );
    return;
  }
  const row = await withDb((db) =>
    db.customFieldValue.findFirst({
      where: {
        organizationId: claim.organizationId,
        customFieldId: field.id,
        entityType: CustomFieldEntityType.Document,
        entityId: artifactId,
      },
    })
  );
  const value = nativeFieldValueToProvider(
    field.fieldType,
    storedNativeFieldValue(field.fieldType, row),
    mapping.enumOptionIds
  );
  if (!value.ok) {
    if (
      value.error === GitHubSyncRequestReason.EnumOptionPublicationPending &&
      !(await hasDefinitionWork(claim.organizationId, project.id, field.id))
    ) {
      await githubNativeProjectFieldService.enqueueDefinition(
        claim.organizationId,
        actorId,
        field.id
      );
    }
    await githubSyncRequestQueue.reschedule(claim, value.error, 5);
    return;
  }
  if (
    input.backfill &&
    (isDeepStrictEqual(
      parseJsonObject(mapping.confirmedValues)?.[itemId] ?? null,
      value.value
    ) ||
      (await pendingValueCommand(
        claim.organizationId,
        project.projectId,
        mapping.providerFieldId,
        itemId
      )))
  ) {
    await githubSyncRequestQueue.settle(claim);
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  if (
    input.backfill &&
    (await pendingNativeValueIntent(
      claim,
      input.projectMirrorId,
      field.id,
      artifactId
    ))
  ) {
    await githubSyncRequestQueue.settle(claim);
    return;
  }
  const result = await githubProjectMutationService.enqueueCommand(
    claim.organizationId,
    actorId,
    value.value === null
      ? {
          kind: GitHubProjectCommandKind.ClearFieldValue,
          projectId: project.projectId,
          itemId,
          fieldId: mapping.providerFieldId,
        }
      : {
          kind: GitHubProjectCommandKind.SetFieldValue,
          projectId: project.projectId,
          itemId,
          fieldId: mapping.providerFieldId,
          value: value.value,
        }
  );
  if (!result.ok) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldPublicationDenied,
      300
    );
    return;
  }
  await githubSyncRequestQueue.settle(claim);
}

function pendingNativeValueIntent(
  claim: GitHubSyncRequest,
  projectMirrorId: string,
  customFieldId: string,
  artifactId: string
) {
  return withDb((db) =>
    db.gitHubSyncRequest.findFirst({
      where: {
        organizationId: claim.organizationId,
        operationKey: `native-field:${projectMirrorId}:${customFieldId}:${artifactId}`,
        id: { not: claim.id },
      },
      select: { id: true },
    })
  );
}

async function handleUnrepresentableDefinition(
  claim: GitHubSyncRequest,
  projectMirrorId: string,
  mapping: GitHubProjectFieldMirror | null,
  field: NonNullable<Awaited<ReturnType<typeof customFieldsService.findById>>>,
  reason: string
) {
  const context = mapping
    ? await readContext(claim.organizationId, projectMirrorId)
    : null;
  if (!(mapping && context)) {
    if (claim.lastError === reason) {
      await githubSyncRequestQueue.settle(claim);
    } else {
      await githubSyncRequestQueue.reschedule(claim, reason, 300);
    }
    return;
  }
  await withDb.tx((db) =>
    persistConflicts(db, context, {
      [conflictKey(mapping.providerFieldId)]: {
        local: { name: field.name },
        remote: parseJsonObject(mapping.confirmedDefinition) ?? null,
        label: field.name,
      },
    })
  );
  await githubSyncRequestQueue.settle(claim);
}

async function awaitProjectMembership(
  claim: GitHubSyncRequest,
  artifactId: string,
  project: { id: string; nodeId: string }
) {
  if (
    await projectMembershipPending(claim.organizationId, artifactId, project)
  ) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.ProjectMembershipRequired,
      5
    );
    return;
  }
  await githubSyncRequestQueue.settle(claim);
}

function projectMembershipPending(
  organizationId: string,
  artifactId: string,
  project: { id: string; nodeId: string }
) {
  return withDb((db) =>
    db.gitHubSyncRequest.findFirst({
      where: {
        organizationId,
        OR: [
          {
            kind: {
              in: [
                GitHubSyncWorkKind.CreateIssue,
                GitHubSyncWorkKind.NativeProjectMembership,
              ],
            },
            payload: { path: ["artifactId"], equals: artifactId },
          },
          {
            kind: GitHubSyncWorkKind.PublishProject,
            payload: { path: ["command", "artifactId"], equals: artifactId },
          },
          {
            kind: GitHubSyncWorkKind.Project,
            payload: { path: ["projectId"], equals: project.nodeId },
          },
          {
            kind: GitHubSyncWorkKind.ProjectFields,
            payload: { path: ["projectMirrorId"], equals: project.id },
          },
        ],
      },
      select: { id: true },
    })
  );
}

const nativeFieldValueBatchSize = 50;

function readMappedProjectMirrors(
  organizationId: string,
  customFieldId: string
) {
  return withDb(
    (db) =>
      db.$queryRaw<
        { projectMirrorId: string }[]
      >`SELECT p.id AS "projectMirrorId" FROM github_project_mirrors p JOIN github_installations i ON i.id=p.installation_id AND i.organization_id=${organizationId}::uuid AND i.status=${GitHubInstallationStatus.ACTIVE}::"GitHubInstallationStatus" WHERE p.organization_id=${organizationId}::uuid AND (EXISTS(SELECT 1 FROM github_project_field_mirrors f WHERE f.project_mirror_id=p.id AND f.custom_field_id=${customFieldId}::uuid) OR EXISTS(SELECT 1 FROM custom_field_settings s WHERE s.organization_id=${organizationId}::uuid AND s.custom_field_id=${customFieldId}::uuid AND s.entity_type=${CustomFieldEntityType.Project}::"CustomFieldEntityType" AND s.entity_id=p.project_id))`
  );
}

async function hasDefinitionMappings(
  organizationId: string,
  customFieldId: string
): Promise<boolean> {
  const mirroredField = await withDb((db) =>
    db.gitHubProjectFieldMirror.findFirst({
      where: { customFieldId, projectMirror: { organizationId } },
      select: { id: true },
    })
  );
  if (mirroredField) {
    return true;
  }
  const mappings = await readMappedProjectMirrors(
    organizationId,
    customFieldId
  );
  return mappings.length > 0;
}
