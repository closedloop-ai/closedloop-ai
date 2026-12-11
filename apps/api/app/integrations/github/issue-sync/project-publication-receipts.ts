import { isDeepStrictEqual } from "node:util";
import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
  type GitHubProjectFieldConfiguration,
  gitHubProjectCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubProjectMirror,
  type GitHubSyncRequest,
  Prisma,
  withDb,
} from "@repo/database";
import {
  type GitHubProjectSourceRecord,
  gitHubIssueProjectDetailSchema,
} from "@repo/github/issue-projects";
import { customFieldsService } from "@/app/custom-fields/service";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { parseJsonObject } from "@/lib/json-schema";
import { claimLeaseFence, holdClaim } from "./claim-fence";
import {
  creationConfiguration,
  githubNativeProjectFieldService,
} from "./project-field-mutation-service";
import { adoptOptionIdentities } from "./project-field-source-service";
import {
  json,
  nativeTypeForProjectField,
  projectFieldDefinitionFromSource,
} from "./project-field-values";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export async function finishProjectPublication(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror,
  data: Prisma.GitHubProjectMirrorUpdateManyMutationInput,
  membership?: {
    artifactId: string;
    repositoryId: string;
    primaryProjectId?: string | null;
  }
) {
  await withOwnedClaim(
    claim,
    async () => {
      const current = await withDb((db) =>
        db.gitHubProjectMirror.findFirst({
          where: { id: mirror.id, organizationId: claim.organizationId },
          select: { conflict: true },
        })
      );
      const conflicts = receiptConflicts(
        current?.conflict,
        mirror.conflict,
        data
      );
      await withDb((db) =>
        db.gitHubProjectMirror.updateMany({
          where: { id: mirror.id, organizationId: claim.organizationId },
          data: { ...data, ...conflicts },
        })
      );
      await enqueueProjectPublicationObservation(claim, mirror);
      if (membership) {
        await recordPrimaryProjectReceipt(claim, membership);
        await githubSyncRequestQueue.enqueue(claim.organizationId, {
          subjectKey: membership.repositoryId,
          operationKey: `project-membership-observe:${membership.artifactId}:${claim.operationKey}:${claim.claimGeneration}`,
          kind: GitHubSyncWorkKind.IssueProjectMembership,
          payload: { artifactId: membership.artifactId, projectMirrorIds: [] },
        });
      }
      await githubSyncRequestQueue.settle(claim);
    },
    mirror.nodeId
  );
}

export function withOwnedClaim<T>(
  claim: GitHubSyncRequest,
  action: () => Promise<T>,
  providerProjectNodeId?: string
) {
  return withDb.tx(async (db) => {
    if (providerProjectNodeId) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${claim.organizationId}:${providerProjectNodeId}`}, 0::bigint))`;
    }
    if (!(await holdClaim(db, claim, claimLeaseFence))) {
      return false;
    }
    return action();
  });
}

async function recordPrimaryProjectReceipt(
  claim: GitHubSyncRequest,
  membership: { artifactId: string; primaryProjectId?: string | null }
) {
  if (!Object.hasOwn(membership, "primaryProjectId")) {
    return;
  }
  await withDb(async (db) => {
    const issue = await db.gitHubIssueMirror.findFirst({
      where: {
        organizationId: claim.organizationId,
        artifactId: membership.artifactId,
      },
      select: { id: true, confirmed: true },
    });
    if (!issue) {
      return;
    }
    const confirmed = parseJsonObject(issue.confirmed) ?? {};
    if (
      membership.primaryProjectId === null &&
      confirmed.nativeManagedProjectId !==
        parseJsonObject(parseJsonObject(claim.payload)?.command)?.projectId
    ) {
      return;
    }
    await db.gitHubIssueMirror.updateMany({
      where: { id: issue.id, organizationId: claim.organizationId },
      data: {
        confirmed: {
          ...confirmed,
          nativeManagedProjectId: membership.primaryProjectId ?? null,
        },
      },
    });
  });
}

export function recordCreatedNativeField(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror,
  providerFieldId: string,
  nativeFieldId: string,
  observedField: GitHubProjectSourceRecord,
  projectUpdatedAt: string
) {
  return withOwnedClaim(
    claim,
    async () => {
      const command = gitHubProjectCommandSchema.safeParse(
        parseJsonObject(claim.payload)?.command
      );
      const observed = projectFieldDefinitionFromSource(observedField);
      if (
        !(
          claim.actorId &&
          command.success &&
          command.data.kind === GitHubProjectCommandKind.CreateField &&
          command.data.nativeFieldId === nativeFieldId &&
          command.data.projectId === mirror.projectId &&
          observedField.id === providerFieldId &&
          observed.ok &&
          observed.value
        )
      ) {
        throw new Error("Invalid native Project field creation receipt");
      }
      const publication = command.data;
      const actorId = claim.actorId;
      const observedDefinition = observed.value;
      const recorded = await withDb(async (db) => {
        const actor = await db.user.findFirst({
          where: {
            id: actorId,
            organizationId: claim.organizationId,
            active: true,
          },
          select: { id: true },
        });
        const current = await db.gitHubProjectMirror.findFirst({
          where: {
            id: mirror.id,
            organizationId: claim.organizationId,
            project: { is: sourceVisibleProjectWhere(claim.organizationId) },
            organization: { githubIssueSyncConfig: { enabled: true } },
          },
        });
        const field = await customFieldsService.findById(
          nativeFieldId,
          claim.organizationId
        );
        if (
          !(
            actor &&
            current &&
            field &&
            field.fieldType ===
              nativeTypeForProjectField(observedDefinition.dataType)
          )
        ) {
          throw new Error(
            "Native Project field publication target unavailable"
          );
        }
        if (current.observedAt > new Date(projectUpdatedAt)) {
          return false;
        }
        const prior = await db.gitHubProjectFieldMirror.findFirst({
          where: {
            projectMirrorId: mirror.id,
            customFieldId: field.id,
            projectMirror: { organizationId: claim.organizationId },
          },
          orderBy: [
            { deletedAt: { sort: "asc", nulls: "first" } },
            { id: "desc" },
          ],
        });
        const ids = adoptOptionIdentities({}, field, observedDefinition);
        await db.gitHubProjectFieldMirror.updateMany({
          where: {
            projectMirrorId: mirror.id,
            customFieldId: field.id,
            providerFieldId: { not: providerFieldId },
            projectMirror: { organizationId: claim.organizationId },
          },
          data: { deletedAt: new Date() },
        });
        const definition = { ...observedDefinition, name: publication.name };
        await db.gitHubProjectFieldMirror.upsert({
          select: { id: true },
          where: {
            projectMirrorId_providerFieldId: {
              projectMirrorId: mirror.id,
              providerFieldId,
            },
            projectMirror: { organizationId: claim.organizationId },
          },
          create: {
            projectMirrorId: mirror.id,
            providerFieldId,
            customFieldId: field.id,
            namePrefix: prior?.namePrefix ?? "",
            confirmedDefinition: json(definition),
            enumOptionIds: ids,
          },
          update: {
            customFieldId: field.id,
            deletedAt: null,
            confirmedDefinition: json(definition),
            enumOptionIds: ids,
          },
        });
        const raw = parseJsonObject(current.source);
        const fields = gitHubIssueProjectDetailSchema.shape.fields.safeParse(
          raw?.fields
        );
        if (raw && fields.success) {
          const nodes = [
            ...fields.data.nodes.filter((row) => row.id !== providerFieldId),
            observedField,
          ];
          await db.gitHubProjectMirror.updateMany({
            where: { id: mirror.id, organizationId: claim.organizationId },
            data: {
              source: json({ ...raw, fields: { ...fields.data, nodes } }),
              state: Object.keys(parseJsonObject(current.conflict) ?? {}).length
                ? GitHubIssueSyncState.Conflict
                : GitHubIssueSyncState.Pending,
              observedAt: new Date(projectUpdatedAt),
            },
          });
          await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
            subjectKey: `project-fields:${mirror.id}`,
            operationKey: `project-fields:${mirror.id}`,
            kind: GitHubSyncWorkKind.ProjectFields,
            payload: { projectMirrorId: mirror.id },
          });
        }
        return true;
      });
      if (!recorded) {
        return false;
      }
      await githubNativeProjectFieldService.enqueueExistingValues(
        claim.organizationId,
        actorId,
        nativeFieldId,
        mirror.id,
        providerFieldId
      );
      return recorded;
    },
    mirror.nodeId
  );
}

export function nativeFieldCreationWasCancelled(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror,
  nativeFieldId: string,
  observedFieldIds: string[]
) {
  return withOwnedClaim(
    claim,
    () =>
      withDb(async (db) => {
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
          return false;
        }
        const field = await db.customField.findFirst({
          where: { id: nativeFieldId, organizationId: claim.organizationId },
          select: { id: true },
        });
        if (field) {
          return false;
        }
        const mapping = await db.gitHubProjectFieldMirror.findFirst({
          where: {
            projectMirrorId: mirror.id,
            customFieldId: nativeFieldId,
            deletedAt: { not: null },
            projectMirror: { organizationId: claim.organizationId },
          },
          select: { providerFieldId: true },
        });
        return !!mapping && !observedFieldIds.includes(mapping.providerFieldId);
      }),
    mirror.nodeId
  );
}

function receiptConflicts(
  current: Prisma.JsonValue | undefined,
  expected: Prisma.JsonValue | null,
  data: Prisma.GitHubProjectMirrorUpdateManyMutationInput
) {
  const conflicts: Prisma.JsonObject = { ...(parseJsonObject(current) ?? {}) };
  if (Object.hasOwn(data, "conflict")) {
    const acknowledged = parseJsonObject(data.conflict) ?? {};
    const prior = parseJsonObject(expected) ?? {};
    for (const key of ["name", "description", "status"]) {
      if (
        !Object.hasOwn(acknowledged, key) &&
        isDeepStrictEqual(conflicts[key], prior[key])
      ) {
        Reflect.deleteProperty(conflicts, key);
      }
    }
    Object.assign(conflicts, acknowledged);
  }
  return {
    state: Object.keys(conflicts).length
      ? GitHubIssueSyncState.Conflict
      : GitHubIssueSyncState.Pending,
    ...(Object.hasOwn(data, "conflict")
      ? { conflict: Object.keys(conflicts).length ? conflicts : Prisma.DbNull }
      : {}),
  };
}

export function createdFieldConfigurationMatches(
  command: { configuration?: GitHubProjectFieldConfiguration },
  field: GitHubProjectSourceRecord
) {
  if (!command.configuration) {
    return true;
  }
  const observed = projectFieldDefinitionFromSource(field);
  return (
    observed.ok &&
    !!observed.value &&
    isDeepStrictEqual(
      creationConfiguration(observed.value.configuration),
      creationConfiguration(command.configuration)
    )
  );
}

export type GitHubProjectPublicationMirror = Omit<
  GitHubProjectMirror,
  "source"
>;

export async function enqueueProjectPublicationObservation(
  claim: GitHubSyncRequest,
  mirror: GitHubProjectPublicationMirror
) {
  if (mirror.installationId) {
    await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
      subjectKey: `project:${mirror.nodeId}`,
      operationKey: `project-read:${mirror.nodeId}`,
      kind: GitHubSyncWorkKind.Project,
      payload: {
        installationId: mirror.installationId,
        projectId: mirror.nodeId,
      },
    });
    return;
  }
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        issueProjectMirrors: {
          some: { id: mirror.id, organizationId: claim.organizationId },
        },
        removedAt: null,
        installation: {
          organizationId: claim.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true },
    })
  );
  if (repository) {
    await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
      subjectKey: `project:${mirror.nodeId}`,
      operationKey: `project-read:${mirror.nodeId}`,
      kind: GitHubSyncWorkKind.Project,
      payload: { repositoryId: repository.id, projectId: mirror.nodeId },
    });
  }
}
