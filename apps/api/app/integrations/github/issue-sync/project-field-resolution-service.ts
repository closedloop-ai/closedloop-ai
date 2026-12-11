import { isDeepStrictEqual } from "node:util";
import { CustomFieldEntityType } from "@repo/api/src/types/custom-field";
import {
  GitHubProjectCommandKind,
  type GitHubProjectFieldValue,
  GitHubSyncConflictChoice,
  type GitHubSyncConflictResolution,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubProjectFieldMirror,
  type GitHubSyncRequest,
  Prisma,
  withDb,
} from "@repo/database";
import {
  type GitHubIssueProjectDetail,
  gitHubIssueProjectDetailSchema,
} from "@repo/github/issue-projects";
import { z } from "zod";
import { ENUM_OPTION_UPDATE_TX_OPTIONS } from "@/app/custom-fields/enum-options-service";
import { customFieldsService } from "@/app/custom-fields/service";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import { parseJsonObject } from "@/lib/json-schema";
import { type Context, readContext } from "./project-field-context";
import {
  conflictKey,
  lockClaim,
  lockMapping,
  persistConflicts,
  seedAndLockValues,
  sourceValueForItem,
} from "./project-field-items";
import { githubNativeProjectFieldService } from "./project-field-mutation-service";
import {
  adoptOptionIdentities,
  applyDefinition,
  completeSnapshot,
  lockNativeDefinition,
  readMapping,
} from "./project-field-source-service";
import {
  json,
  jsonValue,
  nativeFieldValueToProvider,
  nativeProjectFieldDefinition,
  type ProjectFieldDefinition,
  projectFieldDefinitionFromSource,
  sourceProjectFieldValue,
  storedNativeFieldValue,
} from "./project-field-values";
import { githubProjectMutationService } from "./project-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const resolutionSchema = z.object({
  projectMirrorId: z.uuid(),
  providerFieldId: z.string(),
  itemId: z.string().optional(),
  actorId: z.uuid(),
  choice: z.enum(GitHubSyncConflictChoice),
  local: z.json(),
  remote: z.json(),
});
type Resolution = z.infer<typeof resolutionSchema>;

export const githubProjectFieldResolutionService = {
  async resolveQueuedConflicts(
    organizationId: string,
    actorId: string,
    projectId: string,
    choices: GitHubSyncConflictResolution["choices"]
  ) {
    const mirror = await withDb((db) =>
      db.gitHubProjectMirror.findFirst({
        where: { organizationId, projectId },
        include: { fieldMirrors: true },
      })
    );
    if (!mirror) {
      return;
    }
    const conflicts = parseJsonObject(mirror.conflict) ?? {};
    for (const [key, choice] of Object.entries(choices)) {
      const mapping = mirror.fieldMirrors.find(
        (field) =>
          key === conflictKey(field.providerFieldId) ||
          key.startsWith(`${conflictKey(field.providerFieldId)}:`)
      );
      const pair = parseJsonObject(conflicts[key]);
      if (
        !(
          mapping &&
          pair &&
          Object.hasOwn(pair, "local") &&
          Object.hasOwn(pair, "remote")
        )
      ) {
        continue;
      }
      const prefix = conflictKey(mapping.providerFieldId);
      const itemId = key === prefix ? undefined : key.slice(prefix.length + 1);
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: `project-fields:${mirror.id}`,
        operationKey: `project-field-resolution:${mirror.id}:${key}`,
        kind: GitHubSyncWorkKind.ProjectFieldResolution,
        actorId,
        payload: {
          projectMirrorId: mirror.id,
          providerFieldId: mapping.providerFieldId,
          ...(itemId ? { itemId } : {}),
          actorId,
          choice,
          local: pair.local,
          remote: pair.remote,
        },
      });
    }
  },
  async executeResolution(claim: GitHubSyncRequest) {
    const input = resolutionSchema.parse(claim.payload);
    const context = await readContext(
      claim.organizationId,
      input.projectMirrorId
    );
    const actor = await withDb((db) =>
      db.user.findFirst({
        where: {
          id: input.actorId,
          organizationId: claim.organizationId,
          active: true,
        },
        select: { id: true },
      })
    );
    if (!(context && actor && claim.actorId === input.actorId)) {
      await retry(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const source = gitHubIssueProjectDetailSchema.safeParse(
      context.mirror.source
    );
    if (!(source.success && completeSnapshot(source.data))) {
      await retry(
        claim,
        GitHubSyncRequestReason.ProjectFieldSnapshotIncomplete,
        30
      );
      return;
    }
    const mapping = await readMapping(
      claim.organizationId,
      context.mirror.id,
      input.providerFieldId
    );
    if (!mapping) {
      await retry(
        claim,
        GitHubSyncRequestReason.ProjectFieldMappingRequired,
        300
      );
      return;
    }
    if (input.itemId) {
      await resolveItem(claim, context, mapping, input);
    } else {
      await resolveDefinition(claim, context, mapping, input);
    }
  },
};

async function resolveDefinition(
  claim: GitHubSyncRequest,
  context: Context,
  mapping: GitHubProjectFieldMirror,
  input: Resolution
) {
  await withResolution(
    claim,
    context,
    mapping,
    async (db, current, freshMapping, field, source) => {
      const record = source.fields.nodes.find(
        (row) => row.id === mapping.providerFieldId
      );
      const definition = record
        ? projectFieldDefinitionFromSource(record)
        : null;
      if (definition && !definition.ok) {
        await retry(claim, definition.error, 30);
        return;
      }
      const remote = definition?.ok ? definition.value : null;
      const ids = remote
        ? adoptOptionIdentities(freshMapping.enumOptionIds, field, remote)
        : z.record(z.string(), z.string()).parse(freshMapping.enumOptionIds);
      const local = nativeProjectFieldDefinition(
        field,
        freshMapping.namePrefix,
        ids,
        remote ?? input.local
      );
      if (!local.ok) {
        await resolveUnrepresentableDefinition(
          db,
          claim,
          current,
          freshMapping,
          field,
          input,
          remote,
          ids
        );
        return;
      }
      const key = conflictKey(mapping.providerFieldId);
      if (
        !(
          isDeepStrictEqual(local.value, input.local) &&
          isDeepStrictEqual(remote, input.remote)
        )
      ) {
        await changedConflict(
          db,
          claim,
          current,
          key,
          local.value,
          remote,
          field.name
        );
        return;
      }
      await applyDefinitionChoice(
        db,
        claim,
        current,
        freshMapping,
        field,
        input,
        remote,
        ids,
        local.value
      );
      await githubSyncRequestQueue.settle(claim);
    }
  );
}

async function resolveItem(
  claim: GitHubSyncRequest,
  context: Context,
  mapping: GitHubProjectFieldMirror,
  input: Resolution
) {
  await withResolution(
    claim,
    context,
    mapping,
    async (db, current, freshMapping, field, source) => {
      const item = source.items.nodes.find((row) => row.id === input.itemId);
      const issue = await readItemIssue(
        db,
        claim,
        freshMapping,
        item,
        input.itemId
      );
      const record = source.fields.nodes.find(
        (row) => row.id === mapping.providerFieldId
      );
      const parsed = record ? projectFieldDefinitionFromSource(record) : null;
      if (!(issue && parsed?.ok && parsed.value && input.itemId)) {
        await retry(
          claim,
          GitHubSyncRequestReason.SourceFieldValueUnavailable,
          30
        );
        return;
      }
      await seedAndLockValues(db, claim.organizationId, field.id, [
        issue.artifactId,
      ]);
      const stored = await db.customFieldValue.findFirst({
        where: {
          organizationId: claim.organizationId,
          customFieldId: field.id,
          entityType: CustomFieldEntityType.Document,
          entityId: issue.artifactId,
        },
      });
      const local = nativeFieldValueToProvider(
        field.fieldType,
        storedNativeFieldValue(field.fieldType, stored),
        freshMapping.enumOptionIds
      );
      const remote = sourceProjectFieldValue(
        parsed.value,
        item ? sourceValueForItem(item, mapping.providerFieldId) : undefined,
        freshMapping.enumOptionIds
      );
      if (!(local.ok && remote.ok)) {
        await retry(
          claim,
          GitHubSyncRequestReason.SourceFieldValueMappingPending,
          30
        );
        return;
      }
      const key = conflictKey(mapping.providerFieldId, input.itemId);
      if (
        !(
          isDeepStrictEqual(local.value, input.local) &&
          isDeepStrictEqual(remote.value.providerValue, input.remote)
        )
      ) {
        await changedConflict(
          db,
          claim,
          current,
          key,
          local.value,
          remote.value.providerValue,
          parsed.value.name
        );
        return;
      }
      const applied = await applyItemChoice(
        db,
        claim,
        current,
        freshMapping,
        field,
        input,
        issue.artifactId,
        !!item,
        remote.value
      );
      if (applied) {
        await githubSyncRequestQueue.settle(claim);
      }
    }
  );
}

function withResolution(
  claim: GitHubSyncRequest,
  context: Context,
  mapping: GitHubProjectFieldMirror,
  action: (
    db: Prisma.TransactionClient,
    current: Context,
    mapping: GitHubProjectFieldMirror,
    field: NonNullable<
      Awaited<ReturnType<typeof customFieldsService.findById>>
    >,
    source: GitHubIssueProjectDetail
  ) => Promise<void>
) {
  return withDb.tx(async (db) => {
    if (!(await lockClaim(db, claim, context.mirror.nodeId))) {
      return;
    }
    const freshMapping = await lockMapping(db, mapping, claim.organizationId);
    if (freshMapping.deletedAt) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    await lockNativeDefinition(
      db,
      freshMapping.customFieldId,
      claim.organizationId
    );
    await db.$queryRaw`SELECT id FROM github_project_mirrors WHERE id=${context.mirror.id}::uuid AND organization_id=${claim.organizationId}::uuid FOR UPDATE`;
    const current = await readContext(claim.organizationId, context.mirror.id);
    const field = await customFieldsService.findById(
      freshMapping.customFieldId,
      claim.organizationId
    );
    const source = gitHubIssueProjectDetailSchema.safeParse(
      current?.mirror.source
    );
    if (
      !(current && field && source.success && completeSnapshot(source.data))
    ) {
      await retry(
        claim,
        GitHubSyncRequestReason.SourceFieldSnapshotUnavailable,
        30
      );
      return;
    }
    await action(db, current, freshMapping, field, source.data);
  }, ENUM_OPTION_UPDATE_TX_OPTIONS);
}

async function changedConflict(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  context: Context,
  key: string,
  local: unknown,
  remote: unknown,
  label: string
) {
  await persistConflicts(db, context, {
    [key]: isDeepStrictEqual(local, remote)
      ? null
      : { local: jsonValue(local), remote: jsonValue(remote), label },
  });
  await githubSyncRequestQueue.settle(claim);
}

async function enqueueSource(
  claim: GitHubSyncRequest,
  projectMirrorId: string
) {
  await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
    subjectKey: `project-fields:${projectMirrorId}`,
    operationKey: `project-fields:${projectMirrorId}`,
    kind: GitHubSyncWorkKind.ProjectFields,
    payload: { projectMirrorId },
  });
}

const retry = githubSyncRequestQueue.reschedule;

async function applyDefinitionChoice(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  current: Context,
  mapping: GitHubProjectFieldMirror,
  field: NativeField,
  input: Resolution,
  remote: ProjectFieldDefinition | null,
  ids: Record<string, string>,
  local: ProjectFieldDefinition
) {
  const key = conflictKey(mapping.providerFieldId);
  if (input.choice === GitHubSyncConflictChoice.Local) {
    await db.gitHubProjectFieldMirror.update({
      select: { id: true },
      where: {
        id: mapping.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: {
        confirmedDefinition: remote ? json(remote) : Prisma.JsonNull,
        enumOptionIds: ids,
      },
    });
    await persistConflicts(db, current, { [key]: null });
    await githubNativeProjectFieldService.enqueueDefinition(
      claim.organizationId,
      input.actorId,
      mapping.customFieldId,
      local
    );
  } else {
    await applyRemoteDefinition(
      db,
      claim,
      current,
      mapping,
      field,
      remote,
      ids
    );
  }
}

async function applyRemoteDefinition(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  current: Context,
  mapping: GitHubProjectFieldMirror,
  field: NativeField,
  remote: ProjectFieldDefinition | null,
  ids: Record<string, string>
) {
  if (remote) {
    await applyDefinition(
      claim.organizationId,
      field,
      mapping.namePrefix,
      remote,
      ids
    );
  } else {
    await customFieldsService.deleteField(field.id, claim.organizationId);
  }
  await db.gitHubProjectFieldMirror.update({
    select: { id: true },
    where: {
      id: mapping.id,
      projectMirror: { organizationId: claim.organizationId },
    },
    data: {
      confirmedDefinition: remote ? json(remote) : Prisma.JsonNull,
      enumOptionIds: ids,
      ...(remote ? {} : { deletedAt: new Date() }),
    },
  });
  await persistConflicts(db, current, {
    [conflictKey(mapping.providerFieldId)]: null,
  });
  await enqueueSource(claim, current.mirror.id);
}

async function resolveUnrepresentableDefinition(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  current: Context,
  mapping: GitHubProjectFieldMirror,
  field: NativeField,
  input: Resolution,
  remote: ProjectFieldDefinition | null,
  ids: Record<string, string>
) {
  if (input.choice === GitHubSyncConflictChoice.Local) {
    await githubSyncRequestQueue.settle(claim);
    return;
  }
  if (!isDeepStrictEqual(remote, input.remote)) {
    await changedConflict(
      db,
      claim,
      current,
      conflictKey(mapping.providerFieldId),
      { name: field.name },
      remote,
      field.name
    );
    return;
  }
  await applyRemoteDefinition(db, claim, current, mapping, field, remote, ids);
  await githubSyncRequestQueue.settle(claim);
}

type NativeField = NonNullable<
  Awaited<ReturnType<typeof customFieldsService.findById>>
>;
async function applyItemChoice(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  current: Context,
  mapping: GitHubProjectFieldMirror,
  field: NativeField,
  input: Resolution,
  artifactId: string,
  itemPresent: boolean,
  remote: {
    providerValue: GitHubProjectFieldValue | null;
    nativeValue: string | number | string[] | null;
  }
) {
  if (!input.itemId) {
    return false;
  }
  const key = conflictKey(mapping.providerFieldId, input.itemId);
  const confirmed: Prisma.JsonObject =
    parseJsonObject(mapping.confirmedValues) ?? {};
  confirmed[input.itemId] = jsonValue(remote.providerValue);
  if (input.choice === GitHubSyncConflictChoice.Local) {
    if (!itemPresent) {
      const added = await githubProjectMutationService.enqueueCommand(
        claim.organizationId,
        input.actorId,
        {
          kind: GitHubProjectCommandKind.Membership,
          projectId: current.mirror.projectId,
          artifactId,
          present: true,
        }
      );
      if (!added.ok) {
        await retry(
          claim,
          GitHubSyncRequestReason.ProjectMembershipPublicationRequired,
          30
        );
        return false;
      }
    }
    await db.gitHubProjectFieldMirror.update({
      select: { id: true },
      where: {
        id: mapping.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { confirmedValues: confirmed },
    });
    await persistConflicts(db, current, { [key]: null });
    await githubNativeProjectFieldService.enqueueValue(
      claim.organizationId,
      input.actorId,
      field.id,
      artifactId
    );
  } else {
    const written =
      await customFieldValuesService.setValueForEntityInTransaction(
        db,
        field.id,
        CustomFieldEntityType.Document,
        artifactId,
        claim.organizationId,
        remote.nativeValue
      );
    if (!written.ok) {
      await retry(
        claim,
        GitHubSyncRequestReason.NativeProjectFieldValueRejected,
        30
      );
      return false;
    }
    if (!itemPresent) {
      await customFieldValuesService.detachField(
        field.id,
        CustomFieldEntityType.Document,
        artifactId,
        claim.organizationId
      );
    }
    await db.gitHubProjectFieldMirror.update({
      select: { id: true },
      where: {
        id: mapping.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { confirmedValues: confirmed },
    });
    await persistConflicts(db, current, { [key]: null });
    await enqueueSource(claim, current.mirror.id);
  }
  return true;
}

function readItemIssue(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  mapping: GitHubProjectFieldMirror,
  item: GitHubIssueProjectDetail["items"]["nodes"][number] | undefined,
  itemId: string | undefined
) {
  const artifactIds = parseJsonObject(mapping.itemArtifactIds) ?? {};
  const artifactId = artifactIds[itemId ?? ""];
  if (!(item?.content?.id || typeof artifactId === "string")) {
    return null;
  }
  return db.gitHubIssueMirror.findFirst({
    where: {
      organizationId: claim.organizationId,
      ...(item?.content?.id
        ? { nodeId: item.content.id }
        : { artifactId: String(artifactId) }),
      artifact: { organizationId: claim.organizationId },
      repository: {
        removedAt: null,
        installation: {
          organizationId: claim.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
    },
  });
}
