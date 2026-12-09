import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  CustomFieldEntityType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
  gitHubProjectCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import {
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
import {
  ENUM_OPTION_UPDATE_TX_OPTIONS,
  enumOptionsService,
} from "@/app/custom-fields/enum-options-service";
import { customFieldsService } from "@/app/custom-fields/service";
import { parseJsonObject } from "@/lib/json-schema";
import { checkpointClaim, claimGenerationFence } from "./claim-fence";
import { mergeGitHubFields } from "./merge";
import { type Context, readContext } from "./project-field-context";
import {
  conflictKey,
  ensureAttachment,
  importValues,
  lockClaim,
  lockMapping,
  persistConflicts,
  selectChangedItems,
} from "./project-field-items";
import { githubNativeProjectFieldService } from "./project-field-mutation-service";
import {
  definitionOptions,
  json,
  nativeProjectFieldDefinition,
  nativeTypeForProjectField,
  type ProjectFieldDefinition,
  projectFieldDefinitionFromSource,
  providerDefinitionSchema,
  sourceProjectOptionColor,
} from "./project-field-values";
import { projectOperationMarker } from "./project-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const sourceRequestSchema = z.object({
  historical: z.boolean().optional(),
  projectMirrorId: z.uuid(),
  fieldIndex: z.number().int().nonnegative().safe().default(0),
  itemOffset: z.number().int().nonnegative().safe().default(0),
  sourceRevision: z.string().optional(),
  pendingLocal: z.boolean().default(false),
});

export const githubProjectFieldSourceService = {
  async execute(claim: GitHubSyncRequest) {
    const input = sourceRequestSchema.parse(claim.payload);
    const context = await readContext(
      claim.organizationId,
      input.projectMirrorId
    );
    if (!context) {
      await retry(claim, GitHubSyncRequestReason.ProjectUnavailable, 300);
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
    const revision = createHash("sha256")
      .update(JSON.stringify(context.mirror.source))
      .digest("hex");
    if (input.sourceRevision && input.sourceRevision !== revision) {
      await checkpoint(
        claim,
        sourceRequestSchema.parse({
          projectMirrorId: input.projectMirrorId,
          ...(input.historical ? { historical: true } : {}),
          sourceRevision: revision,
        })
      );
      return;
    }
    input.sourceRevision = revision;
    const sourceField = source.data.fields.nodes[input.fieldIndex];
    if (!sourceField) {
      await finishSource(claim, input, context, source.data);
      return;
    }
    if (!sourceField.id) {
      throw new Error(
        `GitHub Project ${context.mirror.nodeId} field has no stable identity`
      );
    }
    const parsed = projectFieldDefinitionFromSource(sourceField);
    if (!parsed.ok) {
      await retry(claim, parsed.error, 30);
      return;
    }
    if (!parsed.value) {
      await nextField(claim, input);
      return;
    }
    if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
      return;
    }
    const mapping =
      input.itemOffset === 0
        ? await ensureDefinition(
            claim,
            context,
            sourceField.id,
            parsed.value,
            source.data
          )
        : await readMapping(
            claim.organizationId,
            context.mirror.id,
            sourceField.id
          );
    if (!mapping || mapping.deletedAt) {
      await nextField(claim, input);
      return;
    }
    const field = await customFieldsService.findById(
      mapping.customFieldId,
      claim.organizationId
    );
    if (!field) {
      await nextField(claim, input);
      return;
    }
    await ensureAttachment(
      claim,
      field.id,
      CustomFieldEntityType.Project,
      context.mirror.projectId,
      input.fieldIndex
    );
    const batch = await selectChangedItems(
      claim.organizationId,
      mapping,
      parsed.value,
      source.data.items.nodes,
      input.itemOffset
    );
    if (!batch.ok) {
      await retry(claim, batch.reason, 30);
      return;
    }
    const outcome = await importValues(
      claim,
      context,
      mapping,
      field,
      parsed.value,
      batch.selected
    );
    if (!outcome.ok) {
      await retry(claim, outcome.reason, 30);
      return;
    }
    input.pendingLocal ||= outcome.pendingLocal;
    input.itemOffset = batch.nextOffset;
    if (input.itemOffset >= batch.total) {
      await nextField(claim, input);
    } else {
      await checkpoint(claim, input);
    }
  },
};

type SourceRequest = z.infer<typeof sourceRequestSchema>;

export function completeSnapshot(source: GitHubIssueProjectDetail) {
  return (
    !(
      source.fields.pageInfo.hasNextPage || source.items.pageInfo.hasNextPage
    ) &&
    source.items.nodes.every((item) => {
      const values = gitHubIssueProjectDetailSchema.shape.fields.safeParse(
        item.fieldValues
      );
      return values.success && !values.data.pageInfo.hasNextPage;
    })
  );
}

export function readMapping(
  organizationId: string,
  projectMirrorId: string,
  providerFieldId: string
) {
  return withDb((db) =>
    db.gitHubProjectFieldMirror.findFirst({
      where: {
        projectMirrorId,
        providerFieldId,
        projectMirror: { organizationId },
      },
    })
  );
}

function ensureDefinition(
  claim: GitHubSyncRequest,
  context: Context,
  providerFieldId: string,
  incoming: ProjectFieldDefinition,
  source: GitHubIssueProjectDetail
) {
  return withDb.tx(async (db) => {
    if (!(await lockClaim(db, claim, context.mirror.nodeId))) {
      return null;
    }
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project-field:${claim.organizationId}:${context.mirror.id}:${providerFieldId}`}, 0::bigint))`;
    const mapping = await readMapping(
      claim.organizationId,
      context.mirror.id,
      providerFieldId
    );
    if (mapping?.deletedAt) {
      return mapping;
    }
    if (!mapping) {
      const adopted = await adoptPendingField(
        db,
        claim,
        context,
        providerFieldId,
        incoming
      );
      if (adopted) {
        return adopted;
      }
      return createMapping(
        db,
        claim,
        context,
        providerFieldId,
        incoming,
        source
      );
    }
    const observed = await normalizePendingDefinition(
      db,
      claim,
      context,
      mapping,
      incoming
    );
    await lockNativeDefinition(db, mapping.customFieldId, claim.organizationId);
    const field = await customFieldsService.findById(
      mapping.customFieldId,
      claim.organizationId
    );
    if (!field) {
      return db.gitHubProjectFieldMirror.update({
        where: {
          id: mapping.id,
          projectMirror: { organizationId: claim.organizationId },
        },
        data: { deletedAt: new Date() },
      });
    }
    const ids = adoptOptionIdentities(mapping.enumOptionIds, field, observed);
    const local = nativeProjectFieldDefinition(
      field,
      mapping.namePrefix,
      ids,
      observed
    );
    const key = conflictKey(providerFieldId);
    if (!local.ok) {
      await persistConflicts(db, context, {
        [key]: {
          local: { name: field.name },
          remote: json(observed),
          label: observed.name,
        },
      });
      return db.gitHubProjectFieldMirror.update({
        where: {
          id: mapping.id,
          projectMirror: { organizationId: claim.organizationId },
        },
        data: { enumOptionIds: ids },
      });
    }
    const base = parseJsonObject(mapping.confirmedDefinition) ?? {};
    const merged = mergeGitHubFields(base, json(local.value), json(observed));
    if (Object.keys(merged.conflicts).length) {
      await persistConflicts(db, context, {
        [key]: {
          local: json(local.value),
          remote: json(observed),
          label: observed.name,
        },
      });
      return db.gitHubProjectFieldMirror.update({
        where: {
          id: mapping.id,
          projectMirror: { organizationId: claim.organizationId },
        },
        data: { enumOptionIds: ids },
      });
    }
    const desired = parseDefinition(merged.merged);
    if (nativeTypeForProjectField(desired.dataType) !== field.fieldType) {
      await persistConflicts(db, context, {
        [key]: {
          local: json(local.value),
          remote: json(observed),
          label: observed.name,
        },
      });
      return mapping;
    }
    await applyDefinition(
      claim.organizationId,
      field,
      mapping.namePrefix,
      desired,
      ids
    );
    await persistConflicts(db, context, { [key]: null });
    return db.gitHubProjectFieldMirror.update({
      where: {
        id: mapping.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { enumOptionIds: ids, confirmedDefinition: json(observed) },
    });
  }, ENUM_OPTION_UPDATE_TX_OPTIONS);
}

export async function applyDefinition(
  organizationId: string,
  field: CustomFieldWithOptions,
  namePrefix: string,
  definition: ProjectFieldDefinition,
  ids: Record<string, string>
) {
  const name = `${namePrefix}${definition.name}`;
  if (name !== field.name) {
    await customFieldsService.updateField(field.id, organizationId, { name });
  }
  const desired = definitionOptions(definition);
  await freeOptionNames(organizationId, field, desired, ids);
  const ordered: string[] = [];
  for (const [sortOrder, sourceOption] of desired.entries()) {
    const mappedId = sourceOption.id ? ids[sourceOption.id] : undefined;
    let option =
      field.enumOptions.find((row) => row.id === mappedId) ??
      field.enumOptions.find(
        (row) =>
          !Object.values(ids).includes(row.id) && row.name === sourceOption.name
      );
    const color = requiredOptionColor(sourceOption.color);
    if (!option) {
      option = await enumOptionsService.createEnumOption(
        field.id,
        organizationId,
        { name: sourceOption.name, color, enabled: true, sortOrder }
      );
      field.enumOptions.push(option);
    } else if (
      option.name !== sourceOption.name ||
      option.color !== color ||
      !option.enabled
    ) {
      option = await enumOptionsService.updateEnumOption(
        option.id,
        field.id,
        organizationId,
        { name: sourceOption.name, color, enabled: true }
      );
    }
    if (sourceOption.id) {
      ids[sourceOption.id] = option.id;
    }
    ordered.push(option.id);
  }
  const desiredProviderIds = new Set(
    desired.flatMap((option) => (option.id ? [option.id] : []))
  );
  for (const [providerId, nativeId] of Object.entries(ids)) {
    if (desiredProviderIds.has(providerId)) {
      continue;
    }
    const option = field.enumOptions.find((row) => row.id === nativeId);
    if (option?.enabled) {
      await enumOptionsService.updateEnumOption(
        option.id,
        field.id,
        organizationId,
        { enabled: false }
      );
    }
  }
  const allIds = [
    ...ordered,
    ...field.enumOptions
      .filter((option) => !ordered.includes(option.id))
      .map((option) => option.id),
  ];
  if (
    allIds.length &&
    !isDeepStrictEqual(
      allIds,
      field.enumOptions.map((option) => option.id)
    )
  ) {
    await enumOptionsService.reorderEnumOptions(
      field.id,
      organizationId,
      allIds
    );
  }
}

async function finishSource(
  claim: GitHubSyncRequest,
  input: SourceRequest,
  context: Context,
  source: GitHubIssueProjectDetail
) {
  const mappings = await withDb((db) =>
    db.gitHubProjectFieldMirror.findMany({
      where: {
        projectMirrorId: context.mirror.id,
        projectMirror: { organizationId: claim.organizationId },
        deletedAt: null,
      },
    })
  );
  const presentIds = source.fields.nodes.flatMap((field) =>
    field.id ? [field.id] : []
  );
  for (const mapping of mappings) {
    if (presentIds.includes(mapping.providerFieldId)) {
      continue;
    }
    const replacement = mappings.some(
      (other) =>
        other.id !== mapping.id &&
        other.customFieldId === mapping.customFieldId &&
        presentIds.includes(other.providerFieldId)
    );
    const pending = await cleanupMissingField(
      claim,
      context,
      mapping,
      replacement
    );
    input.pendingLocal ||= pending;
  }

  await withDb.tx(async (db) => {
    if (!(await lockClaim(db, claim, context.mirror.nodeId))) {
      return;
    }
    const mirror = await db.gitHubProjectMirror.findFirst({
      where: { id: context.mirror.id, organizationId: claim.organizationId },
      select: { conflict: true },
    });
    const conflicts = parseJsonObject(mirror?.conflict) ?? {};
    let state: GitHubIssueSyncState = GitHubIssueSyncState.Current;
    if (Object.keys(conflicts).length) {
      state = GitHubIssueSyncState.Conflict;
    } else if (
      input.pendingLocal ||
      (await db.gitHubSyncRequest.findFirst({
        where: {
          organizationId: claim.organizationId,
          id: { not: claim.id },
          OR: [
            {
              kind: {
                in: [
                  GitHubSyncWorkKind.NativeFieldMutation,
                  GitHubSyncWorkKind.ProjectFieldResolution,
                ],
              },
              payload: { path: ["projectMirrorId"], equals: context.mirror.id },
            },
            {
              kind: GitHubSyncWorkKind.PublishProject,
              OR: [
                {
                  payload: {
                    path: ["command", "projectId"],
                    equals: context.mirror.projectId,
                  },
                },
                {
                  payload: {
                    path: ["projectId"],
                    equals: context.mirror.projectId,
                  },
                },
              ],
            },
          ],
        },
        select: { id: true },
      }))
    ) {
      state = GitHubIssueSyncState.Pending;
    }
    await db.gitHubProjectMirror.updateMany({
      where: { id: context.mirror.id, organizationId: claim.organizationId },
      data: { state },
    });
    await githubSyncRequestQueue.settle(claim);
  });
}

function nextField(claim: GitHubSyncRequest, input: SourceRequest) {
  return checkpoint(claim, {
    ...input,
    fieldIndex: input.fieldIndex + 1,
    itemOffset: 0,
  });
}
function checkpoint(claim: GitHubSyncRequest, input: SourceRequest) {
  return withDb((db) =>
    checkpointClaim(db, claim, claimGenerationFence, input)
  );
}
function requiredOptionColor(color: string) {
  const native = sourceProjectOptionColor(color);
  if (!native) {
    throw new Error(`Unsupported GitHub option color ${color}`);
  }
  return native;
}
export function parseDefinition(value: unknown): ProjectFieldDefinition {
  return providerDefinitionSchema.parse(value);
}
export function adoptOptionIdentities(
  raw: unknown,
  field: CustomFieldWithOptions,
  definition: ProjectFieldDefinition
) {
  const ids = z.record(z.string(), z.string()).parse(raw);
  for (const option of definitionOptions(definition)) {
    if (!option.id || ids[option.id]) {
      continue;
    }
    const native = field.enumOptions.find(
      (candidate) =>
        !Object.values(ids).includes(candidate.id) &&
        candidate.name === option.name
    );
    if (native) {
      ids[option.id] = native.id;
    }
  }
  return ids;
}
const retry = githubSyncRequestQueue.reschedule;

export async function lockNativeDefinition(
  db: Prisma.TransactionClient,
  fieldId: string,
  organizationId: string
) {
  await db.$queryRaw`SELECT id FROM custom_fields WHERE id=${fieldId}::uuid AND organization_id=${organizationId}::uuid FOR UPDATE`;
  await db.$queryRaw`SELECT o.id FROM custom_field_enum_options o JOIN custom_fields f ON f.id=o.custom_field_id WHERE f.id=${fieldId}::uuid AND f.organization_id=${organizationId}::uuid ORDER BY o.id FOR UPDATE OF o`;
}

async function adoptPendingField(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  context: Context,
  providerFieldId: string,
  incoming: ProjectFieldDefinition
) {
  const pending = await db.gitHubSyncRequest.findFirst({
    where: {
      organizationId: claim.organizationId,
      kind: GitHubSyncWorkKind.PublishProject,
      payload: { path: ["identityMarker"], equals: incoming.name },
    },
  });
  const command = gitHubProjectCommandSchema.safeParse(
    parseJsonObject(pending?.payload)?.command
  );
  if (
    !(
      pending?.actorId &&
      incoming.name === projectOperationMarker(pending) &&
      command.success &&
      command.data.kind === GitHubProjectCommandKind.CreateField &&
      command.data.nativeFieldId &&
      command.data.projectId === context.mirror.projectId
    )
  ) {
    return null;
  }
  const actor = await db.user.findFirst({
    where: {
      id: pending.actorId,
      organizationId: claim.organizationId,
      active: true,
    },
    select: { id: true },
  });
  if (!actor) {
    return null;
  }
  const field = await customFieldsService.findById(
    command.data.nativeFieldId,
    claim.organizationId
  );
  if (!field) {
    const tombstone = await db.gitHubProjectFieldMirror.create({
      data: {
        projectMirrorId: context.mirror.id,
        providerFieldId,
        customFieldId: command.data.nativeFieldId,
        namePrefix: "",
        confirmedDefinition: json({ ...incoming, name: command.data.name }),
        deletedAt: new Date(),
      },
    });
    await githubNativeProjectFieldService.enqueueDefinition(
      claim.organizationId,
      pending.actorId,
      command.data.nativeFieldId
    );
    return tombstone;
  }
  if (field.fieldType !== nativeTypeForProjectField(incoming.dataType)) {
    throw new Error("Pending native Project field type changed");
  }
  const previous = await db.gitHubProjectFieldMirror.findFirst({
    where: {
      customFieldId: field.id,
      projectMirrorId: context.mirror.id,
      projectMirror: { organizationId: claim.organizationId },
    },
  });
  const desired = { ...incoming, name: command.data.name };
  const ids = adoptOptionIdentities({}, field, incoming);
  if (previous) {
    await db.gitHubProjectFieldMirror.updateMany({
      where: {
        id: previous.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { deletedAt: new Date() },
    });
  }
  return db.gitHubProjectFieldMirror.create({
    data: {
      projectMirrorId: context.mirror.id,
      providerFieldId,
      customFieldId: field.id,
      namePrefix: previous?.namePrefix ?? "",
      confirmedDefinition: json(desired),
      enumOptionIds: ids,
      confirmedValues: {},
      itemArtifactIds: {},
    },
  });
}

async function createMapping(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  context: Context,
  providerFieldId: string,
  incoming: ProjectFieldDefinition,
  source: GitHubIssueProjectDetail
) {
  const fieldType = nativeTypeForProjectField(incoming.dataType);
  if (!fieldType) {
    return null;
  }
  const namePrefix = `${context.mirror.project.name} (${context.mirror.project.slug ?? source.number}) / `;
  const options = definitionOptions(incoming);
  const field = await customFieldsService.createField(
    claim.organizationId,
    context.configuration.configuredById,
    {
      name: `${namePrefix}${incoming.name}`,
      fieldType,
      entityTypes: [
        CustomFieldEntityType.Project,
        CustomFieldEntityType.Document,
      ],
      enumOptions: options.map((option, sortOrder) => ({
        name: option.name,
        color: requiredOptionColor(option.color),
        enabled: true,
        sortOrder,
      })),
    }
  );
  const enumOptionIds = Object.fromEntries(
    options.flatMap((option, index) =>
      option.id && field.enumOptions[index]
        ? [[option.id, field.enumOptions[index].id]]
        : []
    )
  );
  const mapping = await db.gitHubProjectFieldMirror.create({
    data: {
      projectMirrorId: context.mirror.id,
      providerFieldId,
      customFieldId: field.id,
      namePrefix,
      confirmedDefinition: json(incoming),
      enumOptionIds,
      confirmedValues: {},
    },
  });
  return mapping;
}

async function normalizePendingDefinition(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  context: Context,
  mapping: { customFieldId: string },
  incoming: ProjectFieldDefinition
) {
  const pending = await db.gitHubSyncRequest.findFirst({
    where: {
      organizationId: claim.organizationId,
      kind: GitHubSyncWorkKind.PublishProject,
      payload: { path: ["identityMarker"], equals: incoming.name },
    },
  });
  const command = gitHubProjectCommandSchema.safeParse(
    parseJsonObject(pending?.payload)?.command
  );
  if (
    !(
      pending?.actorId &&
      incoming.name === projectOperationMarker(pending) &&
      command.success &&
      command.data.kind === GitHubProjectCommandKind.CreateField &&
      command.data.nativeFieldId === mapping.customFieldId &&
      command.data.projectId === context.mirror.projectId
    )
  ) {
    return incoming;
  }
  const actor = await db.user.findFirst({
    where: {
      id: pending.actorId,
      organizationId: claim.organizationId,
      active: true,
    },
    select: { id: true },
  });
  return actor ? { ...incoming, name: command.data.name } : incoming;
}

function cleanupMissingField(
  claim: GitHubSyncRequest,
  context: Context,
  mapping: GitHubProjectFieldMirror,
  replacement: boolean
) {
  return withDb.tx(async (db) => {
    if (!(await lockClaim(db, claim, context.mirror.nodeId))) {
      return false;
    }
    const current = await lockMapping(db, mapping, claim.organizationId);
    await lockNativeDefinition(db, current.customFieldId, claim.organizationId);
    const field = await customFieldsService.findById(
      current.customFieldId,
      claim.organizationId
    );
    if (field && !replacement) {
      if (current.confirmedDefinition === null) {
        return true;
      }
      const local = nativeProjectFieldDefinition(
        field,
        current.namePrefix,
        current.enumOptionIds,
        current.confirmedDefinition
      );
      const pendingValue = await db.gitHubSyncRequest.findFirst({
        where: {
          organizationId: claim.organizationId,
          kind: GitHubSyncWorkKind.NativeFieldMutation,
          AND: [
            {
              payload: { path: ["projectMirrorId"], equals: context.mirror.id },
            },
            { payload: { path: ["customFieldId"], equals: field.id } },
          ],
        },
        select: { id: true },
      });
      if (
        !local.ok ||
        pendingValue ||
        !isDeepStrictEqual(local.value, current.confirmedDefinition)
      ) {
        await db.gitHubProjectFieldMirror.updateMany({
          where: {
            id: current.id,
            projectMirror: { organizationId: claim.organizationId },
          },
          data: { confirmedDefinition: Prisma.JsonNull },
        });
        await persistConflicts(db, context, {
          [conflictKey(current.providerFieldId)]: {
            local: local.ok ? json(local.value) : { name: field.name },
            remote: null,
            label: field.name,
          },
        });
        return true;
      }
      await customFieldsService.deleteField(field.id, claim.organizationId);
    }
    await db.gitHubProjectFieldMirror.updateMany({
      where: {
        id: current.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { deletedAt: new Date(), confirmedDefinition: Prisma.JsonNull },
    });
    return false;
  }, ENUM_OPTION_UPDATE_TX_OPTIONS);
}

async function freeOptionNames(
  organizationId: string,
  field: CustomFieldWithOptions,
  desired: ReturnType<typeof definitionOptions>,
  ids: Record<string, string>
) {
  const mappedIds = new Set(Object.values(ids));
  const targetNames = new Map(
    desired.map((option) => [
      option.name,
      option.id
        ? ids[option.id]
        : field.enumOptions.find(
            (row) => !mappedIds.has(row.id) && row.name === option.name
          )?.id,
    ])
  );
  const retainedIds = new Set(targetNames.values());
  for (const option of field.enumOptions) {
    if (
      !targetNames.has(option.name) ||
      targetNames.get(option.name) === option.id
    ) {
      continue;
    }
    const parked = await enumOptionsService.updateEnumOption(
      option.id,
      field.id,
      organizationId,
      {
        name: `${option.name} (${option.id})`,
        ...(retainedIds.has(option.id) ? {} : { enabled: false }),
      }
    );
    Object.assign(option, parked);
  }
}
