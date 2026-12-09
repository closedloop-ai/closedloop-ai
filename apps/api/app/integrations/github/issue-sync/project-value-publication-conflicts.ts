import { isDeepStrictEqual } from "node:util";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
  type GitHubProjectFieldValue,
  GitHubSyncConflictChoice,
  type GitHubSyncConflictResolution,
  gitHubProjectCommandSchema,
  gitHubProjectFieldValueSchema,
} from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, Prisma, withDb } from "@repo/database";
import { projectItemFieldValueForPublication } from "@repo/github/issue-projects";
import pLimit from "p-limit";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { conflictKey } from "./project-field-items";
import { commandOperationKey } from "./project-mutation-service";
import {
  enqueueProjectPublicationObservation,
  type GitHubProjectPublicationMirror,
  withOwnedClaim,
} from "./project-publication-receipts";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export async function readProjectValueBaseline(
  organizationId: string,
  command: GitHubProjectCommand,
  artifactId?: string
): Promise<GitHubProjectFieldValue | null | undefined> {
  if (!isValueCommand(command)) {
    return undefined;
  }
  const rows = await withDb((db) =>
    db.$queryRaw<
      {
        mapped: boolean;
        itemKnown: boolean;
        mappedValue: unknown;
        sourceValue: unknown;
        statusBase: unknown;
      }[]
    >(Prisma.sql`
 SELECT f.id IS NOT NULL AS mapped,EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(m.source#>'{items,nodes}','[]'::jsonb)) item WHERE item->>'id'=${command.itemId}) AS "itemKnown",f.confirmed_values->${command.itemId} AS "mappedValue",i.status_mapping_base AS "statusBase",
  (SELECT v.value FROM jsonb_array_elements(COALESCE(m.source#>'{items,nodes}','[]'::jsonb)) item(value)
   CROSS JOIN LATERAL jsonb_array_elements(COALESCE(item.value#>'{fieldValues,nodes}','[]'::jsonb)) v(value)
   WHERE item.value->>'id'=${command.itemId} AND v.value#>>'{field,id}'=${command.fieldId} LIMIT 1) AS "sourceValue"
 FROM github_project_mirrors m
 LEFT JOIN github_project_field_mirrors f ON f.project_mirror_id=m.id AND f.provider_field_id=${command.fieldId} AND f.deleted_at IS NULL
 LEFT JOIN github_issue_mirrors i ON i.organization_id=m.organization_id AND i.artifact_id=${artifactId ?? null}::uuid
 WHERE m.organization_id=${organizationId}::uuid AND m.project_id=${command.projectId}::uuid LIMIT 1`)
  );
  const row = rows[0];
  if (!row) {
    return undefined;
  }
  const status = parseJsonObject(row.statusBase);
  if (
    status?.projectId === command.projectId &&
    status.fieldId === command.fieldId &&
    typeof status.optionId === "string"
  ) {
    return { singleSelectOptionId: status.optionId };
  }
  if (row.mapped) {
    return gitHubProjectFieldValueSchema
      .nullable()
      .parse(row.mappedValue ?? null);
  }
  return row.itemKnown
    ? projectItemFieldValueForPublication(row.sourceValue)
    : undefined;
}

export async function projectValueWriteDecision(
  claim: GitHubSyncRequest,
  command: ValueCommand,
  mirror: GitHubProjectPublicationMirror,
  remote: GitHubProjectFieldValue | null,
  baseValue: GitHubProjectFieldValue | null | undefined,
  remoteRaw?: Prisma.JsonObject
) {
  const baseline =
    baseValue === undefined
      ? await readProjectValueBaseline(claim.organizationId, command)
      : baseValue;
  if (baseline === undefined) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.ProjectFieldBaselinePending,
      30
    );
    return null;
  }
  const desired = desiredValue(command);
  if (equalValue(remote, desired)) {
    return false;
  }
  if (equalValue(remote, baseline)) {
    return true;
  }
  if (equalValue(desired, baseline)) {
    return false;
  }
  await withOwnedClaim(
    claim,
    async () => {
      const current = await withDb((db) =>
        db.gitHubProjectMirror.findFirst({
          where: { id: mirror.id, organizationId: claim.organizationId },
          select: { conflict: true },
        })
      );
      const conflicts = parseJsonObject(current?.conflict) ?? {};
      await recordObservedScalar(dbScope(claim, mirror), command, remoteRaw);
      await withDb((db) =>
        db.gitHubProjectMirror.updateMany({
          where: { id: mirror.id, organizationId: claim.organizationId },
          data: {
            state: GitHubIssueSyncState.Conflict,
            conflict: {
              ...conflicts,
              [conflictKey(command.fieldId, command.itemId)]: {
                local: desired,
                remote,
              },
            },
          },
        })
      );
      await enqueueProjectPublicationObservation(claim, mirror);
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.FieldConflict,
        300
      );
    },
    mirror.nodeId
  );
  return null;
}

export async function resolveProjectValuePublicationConflicts(
  organizationId: string,
  projectId: string,
  actorId: string,
  choices: GitHubSyncConflictResolution["choices"],
  conflicts: Prisma.JsonObject
): Promise<boolean> {
  const keys = Object.keys(choices).filter(
    (key) => key.startsWith("customField:") && key.split(":").length === 3
  );
  if (!keys.length) {
    return true;
  }
  return await withDb(async (db) => {
    const operations = keys.map((key) => {
      const [, fieldId, itemId] = key.split(":");
      return commandOperationKey(
        {
          kind: GitHubProjectCommandKind.ClearFieldValue,
          projectId,
          fieldId,
          itemId,
        },
        actorId,
        undefined
      );
    });
    const requests = await readInIdChunks(
      operations,
      (operationKeys) =>
        db.gitHubSyncRequest.findMany({
          where: {
            organizationId,
            kind: GitHubSyncWorkKind.PublishProject,
            operationKey: { in: operationKeys },
          },
          select: { id: true, claimGeneration: true, payload: true },
        }),
      pLimit(1)
    );
    const selected = requests.flatMap((request) => {
      const payload = parseJsonObject(request.payload);
      const parsed = gitHubProjectCommandSchema.safeParse(payload?.command);
      if (!(payload && parsed.success && isValueCommand(parsed.data))) {
        return [];
      }
      const key = conflictKey(parsed.data.fieldId, parsed.data.itemId);
      return keys.includes(key)
        ? [{ request, payload, command: parsed.data, key }]
        : [];
    });
    for (const row of selected) {
      const owned = await db.gitHubSyncRequest.updateMany({
        where: {
          id: row.request.id,
          organizationId,
          claimGeneration: row.request.claimGeneration,
        },
        data: { updatedAt: new Date() },
      });
      if (!owned.count) {
        return false;
      }
      const pair = parseJsonObject(conflicts[row.key]);
      if (!(pair && equalValue(desiredValue(row.command), pair.local))) {
        return false;
      }
    }
    for (const row of selected) {
      const pair = parseJsonObject(conflicts[row.key]);
      if (!pair) {
        continue;
      }
      if (choices[row.key] === GitHubSyncConflictChoice.Github) {
        await db.gitHubSyncRequest.deleteMany({
          where: {
            id: row.request.id,
            organizationId,
            claimGeneration: row.request.claimGeneration,
          },
        });
      } else {
        const remote = gitHubProjectFieldValueSchema
          .nullable()
          .parse(pair.remote);
        await githubSyncRequestQueue.enqueueLatest(organizationId, {
          operationKey: commandOperationKey(row.command, actorId, undefined),
          subjectKey: `project:${projectId}`,
          kind: GitHubSyncWorkKind.PublishProject,
          actorId,
          payload: jsonObjectSchema.parse({
            ...row.payload,
            baseValue: remote,
            progress: {},
          }),
        });
      }
    }
    return true;
  });
}

function isValueCommand(
  command: GitHubProjectCommand
): command is ValueCommand {
  return (
    command.kind === GitHubProjectCommandKind.SetFieldValue ||
    command.kind === GitHubProjectCommandKind.ClearFieldValue
  );
}
function desiredValue(command: ValueCommand) {
  return command.kind === GitHubProjectCommandKind.ClearFieldValue
    ? null
    : command.value;
}
function equalValue(left: unknown, right: unknown) {
  return isDeepStrictEqual(comparableValue(left), comparableValue(right));
}
function comparableValue(value: unknown) {
  const parsed = gitHubProjectFieldValueSchema.nullable().parse(value ?? null);
  if (parsed && "multiSelectOptionIds" in parsed) {
    return parsed.multiSelectOptionIds.length
      ? { multiSelectOptionIds: [...parsed.multiSelectOptionIds].sort() }
      : null;
  }
  return parsed;
}
type ValueCommand = Extract<
  GitHubProjectCommand,
  {
    kind:
      | typeof GitHubProjectCommandKind.SetFieldValue
      | typeof GitHubProjectCommandKind.ClearFieldValue;
  }
>;

function dbScope(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror
) {
  return {
    organizationId: claim.organizationId,
    mirrorId: mirror.id,
    projectId: mirror.projectId,
  };
}
async function recordObservedScalar(
  scope: { organizationId: string; mirrorId: string; projectId: string },
  command: ValueCommand,
  remote?: Prisma.JsonObject
) {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
  UPDATE github_project_mirrors m SET source=jsonb_set(m.source,'{items,nodes}',
   COALESCE((SELECT jsonb_agg(CASE WHEN item.value->>'id'=${command.itemId}
    THEN jsonb_set(item.value,'{fieldValues,nodes}',COALESCE((SELECT jsonb_agg(v.value) FROM jsonb_array_elements(COALESCE(item.value#>'{fieldValues,nodes}','[]'::jsonb)) v(value) WHERE v.value#>>'{field,id}' IS DISTINCT FROM ${command.fieldId}),'[]'::jsonb)||${JSON.stringify(remote ? [remote] : [])}::jsonb,true)
    ELSE item.value END ORDER BY item.position) FROM jsonb_array_elements(COALESCE(m.source#>'{items,nodes}','[]'::jsonb)) WITH ORDINALITY item(value,position)),'[]'::jsonb),true)
  WHERE m.id=${scope.mirrorId}::uuid AND m.organization_id=${scope.organizationId}::uuid`)
  );
  await githubSyncRequestQueue.enqueueLatest(scope.organizationId, {
    subjectKey: `project:${scope.projectId}`,
    operationKey: `project-fields:${scope.mirrorId}`,
    kind: GitHubSyncWorkKind.ProjectFields,
    payload: { projectMirrorId: scope.mirrorId },
  });
}
