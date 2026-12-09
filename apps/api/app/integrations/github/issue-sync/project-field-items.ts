import { isDeepStrictEqual } from "node:util";
import {
  CustomFieldEntityType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import {
  type CustomFieldValue,
  type GitHubProjectFieldMirror,
  type GitHubSyncRequest,
  Prisma,
  withDb,
} from "@repo/database";
import {
  type GitHubIssueProjectDetail,
  gitHubIssueProjectDetailSchema,
} from "@repo/github/issue-projects";
import { ENUM_OPTION_UPDATE_TX_OPTIONS } from "@/app/custom-fields/enum-options-service";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { parseJsonObject } from "@/lib/json-schema";
import { claimGenerationFence, holdClaim } from "./claim-fence";
import { mergeGitHubFields } from "./merge";
import type { Context } from "./project-field-context";
import {
  jsonValue,
  nativeFieldValueToProvider,
  type ProjectFieldDefinition,
  sourceProjectFieldValue,
  storedNativeFieldValue,
} from "./project-field-values";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const ITEMS_PER_CLAIM = 4;
export async function ensureAttachment(
  claim: GitHubSyncRequest,
  fieldId: string,
  entityType: CustomFieldEntityType,
  entityId: string,
  sortOrder: number
) {
  const setting = await withDb((db) =>
    db.customFieldSetting.findFirst({
      where: {
        organizationId: claim.organizationId,
        customFieldId: fieldId,
        entityType,
        entityId,
      },
      select: { id: true },
    })
  );
  if (!setting && (await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    await customFieldValuesService.attachField(
      fieldId,
      entityType,
      entityId,
      claim.organizationId,
      { customFieldId: fieldId, sortOrder }
    );
  }
}

export async function importValues(
  claim: GitHubSyncRequest,
  context: Context,
  mapping: GitHubProjectFieldMirror,
  field: CustomFieldWithOptions,
  definition: ProjectFieldDefinition,
  selected: SelectedItem[]
) {
  for (const row of selected.filter((item) => !item.removed)) {
    await ensureAttachment(
      claim,
      field.id,
      CustomFieldEntityType.Document,
      row.artifactId,
      0
    );
  }
  if (!selected.length) {
    return { ok: true as const, pendingLocal: false };
  }
  return withDb.tx(async (db) => {
    if (!(await lockClaim(db, claim, context.mirror.nodeId))) {
      return { ok: false as const, reason: "source_claim_superseded" };
    }
    const freshMapping = await lockMapping(db, mapping, claim.organizationId);
    await seedAndLockValues(
      db,
      claim.organizationId,
      field.id,
      selected.map((row) => row.artifactId)
    );
    const values = await db.customFieldValue.findMany({
      where: {
        organizationId: claim.organizationId,
        customFieldId: field.id,
        entityType: CustomFieldEntityType.Document,
        entityId: { in: selected.map((row) => row.artifactId) },
      },
    });
    const confirmed = parseJsonObject(freshMapping.confirmedValues) ?? {};
    const itemArtifactIds = parseJsonObject(freshMapping.itemArtifactIds) ?? {};
    const patches: Record<string, Prisma.JsonObject | null> = {};
    let pendingLocal = false;
    for (const row of selected) {
      itemArtifactIds[row.item.id] = row.artifactId;
      const result = await importItem(
        db,
        claim,
        freshMapping,
        field,
        definition,
        row,
        values,
        confirmed,
        patches
      );
      if (!result.ok) {
        return result;
      }
      pendingLocal ||= result.pendingLocal;
    }
    await db.gitHubProjectFieldMirror.update({
      select: { id: true },
      where: {
        id: mapping.id,
        projectMirror: { organizationId: claim.organizationId },
      },
      data: { confirmedValues: confirmed, itemArtifactIds },
    });
    await persistConflicts(db, context, patches);
    return { ok: true as const, pendingLocal };
  }, ENUM_OPTION_UPDATE_TX_OPTIONS);
}

export async function seedAndLockValues(
  db: Prisma.TransactionClient,
  organizationId: string,
  fieldId: string,
  entityIds: string[]
) {
  await db.customFieldValue.createMany({
    data: entityIds.map((entityId) => ({
      organizationId,
      customFieldId: fieldId,
      entityType: CustomFieldEntityType.Document,
      entityId,
      multiEnumValueIds: [],
      peopleValueIds: [],
    })),
    skipDuplicates: true,
  });
  await db.$queryRaw`SELECT id FROM custom_field_values WHERE organization_id=${organizationId}::uuid AND custom_field_id=${fieldId}::uuid AND entity_type=${CustomFieldEntityType.Document}::"CustomFieldEntityType" AND entity_id IN (${Prisma.join(entityIds.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE`;
}

export function sourceValueForItem(
  item: GitHubIssueProjectDetail["items"]["nodes"][number],
  providerFieldId: string
) {
  const values = gitHubIssueProjectDetailSchema.shape.fields.parse(
    item.fieldValues
  );
  return values.nodes.find(
    (value) => parseJsonObject(value.field)?.id === providerFieldId
  );
}

export async function lockClaim(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  projectNodeId?: string
) {
  if (projectNodeId) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${claim.organizationId}:${projectNodeId}`},0::bigint))`;
  }
  return holdClaim(db, claim, claimGenerationFence);
}
export async function lockMapping(
  db: Prisma.TransactionClient,
  mapping: GitHubProjectFieldMirror,
  organizationId: string
) {
  await db.gitHubProjectFieldMirror.updateMany({
    where: { id: mapping.id, projectMirror: { organizationId } },
    data: { providerFieldId: mapping.providerFieldId },
  });
  return db.gitHubProjectFieldMirror.findFirstOrThrow({
    where: { id: mapping.id, projectMirror: { organizationId } },
  });
}
export function conflictKey(fieldId: string, itemId?: string) {
  return itemId ? `customField:${fieldId}:${itemId}` : `customField:${fieldId}`;
}

export async function persistConflicts(
  db: Prisma.TransactionClient,
  context: Context,
  patches: Record<string, Prisma.JsonObject | null>
) {
  const mirror = await db.gitHubProjectMirror.findFirst({
    where: {
      id: context.mirror.id,
      organizationId: context.mirror.organizationId,
    },
    select: { conflict: true },
  });
  const conflicts: Prisma.JsonObject = {
    ...(parseJsonObject(mirror?.conflict) ?? {}),
  };
  for (const [key, value] of Object.entries(patches)) {
    if (value) {
      conflicts[key] = value;
    } else {
      Reflect.deleteProperty(conflicts, key);
    }
  }
  await db.gitHubProjectMirror.updateMany({
    where: {
      id: context.mirror.id,
      organizationId: context.mirror.organizationId,
    },
    data: {
      conflict: Object.keys(conflicts).length ? conflicts : Prisma.DbNull,
      ...(Object.keys(conflicts).length
        ? { state: GitHubIssueSyncState.Conflict }
        : {}),
    },
  });
}

type SourceItem = GitHubIssueProjectDetail["items"]["nodes"][number];
type SelectedItem = { item: SourceItem; artifactId: string; removed?: boolean };

export async function selectChangedItems(
  organizationId: string,
  mapping: GitHubProjectFieldMirror,
  definition: ProjectFieldDefinition,
  items: SourceItem[],
  offset: number
) {
  const confirmed = parseJsonObject(mapping.confirmedValues) ?? {};
  const ownership = parseJsonObject(mapping.itemArtifactIds) ?? {};
  const present = new Set(items.map((item) => item.id));
  const activeArtifactIds = new Set(items.map((item) => ownership[item.id]));
  const removed = Object.entries(ownership).filter(
    ([id, artifactId]) =>
      !present.has(id) &&
      typeof artifactId === "string" &&
      !activeArtifactIds.has(artifactId)
  );
  const total = items.length + removed.length;
  const selected: SelectedItem[] = [];
  let nextOffset = offset;
  while (nextOffset < total && selected.length < ITEMS_PER_CLAIM) {
    const scan = scanCandidates(
      mapping,
      definition,
      items,
      confirmed,
      ownership,
      nextOffset
    );
    if (!scan.ok) {
      return scan;
    }
    const candidates = scan.items;
    nextOffset = scan.nextOffset;
    if (candidates.length) {
      const byId = await mappedIssues(organizationId, candidates);
      for (const item of candidates) {
        const artifactId = byId.get(item.content?.id ?? "");
        if (artifactId) {
          selected.push({ item, artifactId });
        }
        if (selected.length === ITEMS_PER_CLAIM) {
          nextOffset = items.indexOf(item) + 1;
          break;
        }
      }
    }
    nextOffset = selectRemoved(
      items.length,
      nextOffset,
      total,
      removed,
      confirmed,
      selected
    );
  }
  return {
    ok: true as const,
    selected: await validateRemovedItems(organizationId, selected),
    nextOffset,
    total,
  };
}

async function importItem(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  freshMapping: GitHubProjectFieldMirror,
  field: CustomFieldWithOptions,
  definition: ProjectFieldDefinition,
  row: SelectedItem,
  values: CustomFieldValue[],
  confirmed: Prisma.JsonObject,
  patches: Record<string, Prisma.JsonObject | null>
) {
  const source = sourceValueForItem(row.item, freshMapping.providerFieldId);
  const incoming = sourceProjectFieldValue(
    definition,
    source,
    freshMapping.enumOptionIds
  );
  if (!incoming.ok) {
    return { ok: false as const, reason: incoming.error };
  }
  const localRow =
    values.find((value) => value.entityId === row.artifactId) ?? null;
  const local = nativeFieldValueToProvider(
    field.fieldType,
    storedNativeFieldValue(field.fieldType, localRow),
    freshMapping.enumOptionIds
  );
  if (!local.ok) {
    return { ok: true as const, pendingLocal: true };
  }
  const baseline = confirmed[row.item.id] ?? null;
  const merged = mergeGitHubFields(
    { value: baseline },
    { value: jsonValue(local.value) },
    { value: jsonValue(incoming.value.providerValue) }
  );
  const key = conflictKey(freshMapping.providerFieldId, row.item.id);
  if (
    Object.keys(merged.conflicts).length ||
    (row.removed &&
      !isDeepStrictEqual(local.value, baseline) &&
      local.value !== null)
  ) {
    patches[key] = {
      local: jsonValue(local.value),
      remote: jsonValue(incoming.value.providerValue),
      label: definition.name,
      ...(row.removed ? { reason: "project_item_removed" } : {}),
    };
    return { ok: true as const, pendingLocal: false };
  }
  if (!isDeepStrictEqual(merged.merged.value, local.value)) {
    const written =
      await customFieldValuesService.setValueForEntityInTransaction(
        db,
        field.id,
        CustomFieldEntityType.Document,
        row.artifactId,
        claim.organizationId,
        incoming.value.nativeValue
      );
    if (!written.ok) {
      return {
        ok: false as const,
        reason: GitHubSyncRequestReason.NativeProjectFieldValueRejected,
      };
    }
  }
  const pendingLocal = !isDeepStrictEqual(
    merged.merged.value,
    incoming.value.providerValue
  );
  if (
    row.removed &&
    isDeepStrictEqual(merged.merged.value, incoming.value.providerValue)
  ) {
    confirmed[row.item.id] = null;
    await customFieldValuesService.detachField(
      field.id,
      CustomFieldEntityType.Document,
      row.artifactId,
      claim.organizationId
    );
  } else {
    confirmed[row.item.id] = jsonValue(incoming.value.providerValue);
  }
  patches[key] = null;
  return { ok: true as const, pendingLocal };
}

function scanCandidates(
  mapping: GitHubProjectFieldMirror,
  definition: ProjectFieldDefinition,
  items: SourceItem[],
  confirmed: Prisma.JsonObject,
  ownership: Prisma.JsonObject,
  offset: number
) {
  const candidates: SourceItem[] = [];
  let nextOffset = offset;
  while (nextOffset < items.length && candidates.length < 500) {
    const item = items[nextOffset];
    nextOffset += 1;
    if (!(item.content?.__typename === "Issue" && item.content.id)) {
      continue;
    }
    const incoming = sourceProjectFieldValue(
      definition,
      sourceValueForItem(item, mapping.providerFieldId),
      mapping.enumOptionIds
    );
    if (!incoming.ok) {
      return { ok: false as const, reason: incoming.error };
    }
    if (
      Object.hasOwn(confirmed, item.id) &&
      typeof ownership[item.id] === "string" &&
      isDeepStrictEqual(confirmed[item.id], incoming.value.providerValue)
    ) {
      continue;
    }
    candidates.push(item);
  }
  return { ok: true as const, items: candidates, nextOffset };
}
async function mappedIssues(organizationId: string, candidates: SourceItem[]) {
  const issues = await withDb((db) =>
    db.gitHubIssueMirror.findMany({
      where: {
        organizationId,
        nodeId: {
          in: candidates.flatMap((item) =>
            item.content?.id ? [item.content.id] : []
          ),
        },
        artifact: { organizationId },
        AND: [sourceVisibleIssueMirrorWhere(organizationId)],
      },
      select: { nodeId: true, artifactId: true },
    })
  );
  const byId = new Map(issues.map((issue) => [issue.nodeId, issue.artifactId]));
  return byId;
}
function selectRemoved(
  itemCount: number,
  offset: number,
  total: number,
  removed: [string, Prisma.JsonValue][],
  confirmed: Prisma.JsonObject,
  selected: SelectedItem[]
) {
  let nextOffset = offset;
  while (
    nextOffset >= itemCount &&
    nextOffset < total &&
    selected.length < ITEMS_PER_CLAIM
  ) {
    const [id, artifactId] = removed[nextOffset - itemCount];
    if (Object.hasOwn(confirmed, id) && confirmed[id] === null) {
      nextOffset += 1;
      continue;
    }
    selected.push({
      item: {
        id,
        type: "ISSUE",
        isArchived: false,
        content: null,
        fieldValues: {
          nodes: [],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
      artifactId: String(artifactId),
      removed: true,
    });
    nextOffset += 1;
  }
  return nextOffset;
}

async function validateRemovedItems(
  organizationId: string,
  selected: SelectedItem[]
) {
  const removedIds = selected
    .filter((row) => row.removed)
    .map((row) => row.artifactId);
  if (!removedIds.length) {
    return selected;
  }
  const existing = await withDb((db) =>
    db.gitHubIssueMirror.findMany({
      where: {
        organizationId,
        artifactId: { in: removedIds },
        artifact: { organizationId },
        AND: [sourceVisibleIssueMirrorWhere(organizationId)],
      },
      select: { artifactId: true },
    })
  );
  const liveIds = new Set(existing.map((row) => row.artifactId));
  return selected.filter((row) => !row.removed || liveIds.has(row.artifactId));
}
