import { createHash } from "node:crypto";
import type { GitHubSyncQueued } from "@repo/api/src/types/github-issue-metadata";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
  gitHubProjectCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import {
  GitHubInstallationStatus,
  type GitHubProjectMirror,
  type GitHubSyncRequest,
  type Prisma,
  withDb,
} from "@repo/database";
import { projectPublicationMarker } from "@repo/github/issue-publication-body";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";
import { jsonObjectSchema } from "@/lib/json-schema";
import { readProjectValueBaseline } from "./project-value-publication-conflicts";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubProjectMutationService = {
  enqueue(organizationId: string, projectId: string, actorId: string) {
    return withDb.tx(async (db) => {
      const mirror = await db.gitHubProjectMirror.findFirst({
        where: {
          organizationId,
          projectId,
          project: { organizationId },
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
        select: { id: true, confirmed: true, project: true },
      });
      if (!mirror) {
        return;
      }
      const desired = nativeProjectFields(mirror.project);
      const request = await githubSyncRequestQueue.enqueueLatest(
        organizationId,
        {
          subjectKey: `project:${projectId}`,
          operationKey: `project-write:${projectId}`,
          actorId,
          kind: GitHubSyncWorkKind.PublishProject,
          payload: {
            projectId,
            desired,
            base: jsonObjectSchema.parse(mirror.confirmed),
          },
        }
      );
      await db.gitHubProjectMirror.updateMany({
        where: { id: mirror.id, organizationId },
        data: { state: GitHubIssueSyncState.Pending },
      });
      return request;
    });
  },

  enqueueCommand(
    organizationId: string,
    actorId: string,
    command: GitHubProjectCommand
  ): Promise<Result<GitHubSyncQueued>> {
    const parsed = gitHubProjectCommandSchema.safeParse(command);
    if (!parsed.success) {
      return Promise.resolve(Result.err(Status.BadRequest));
    }
    return withDb.tx(async (db) => {
      const input = parsed.data;
      const actor = await db.user.findFirst({
        where: { id: actorId, organizationId, active: true },
        select: { id: true },
      });
      const configuration = await db.gitHubIssueSyncConfig.findFirst({
        where: { organizationId, enabled: true },
      });
      if (!(actor && configuration)) {
        return Result.err(Status.Forbidden);
      }
      const project = await db.project.findFirst({
        where: {
          id: input.projectId,
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
        },
      });
      if (!project) {
        return Result.err(Status.NotFound);
      }
      const mirror = await db.gitHubProjectMirror.findFirst({
        where: { organizationId, projectId: input.projectId },
        select: { id: true, ownerId: true, observedAt: true, confirmed: true },
      });
      const targetError = await validateCommandTarget(
        db,
        organizationId,
        input,
        mirror
      );
      if (targetError) {
        return Result.err(targetError);
      }
      const operationKey = commandOperationKey(
        input,
        actorId,
        mirror?.observedAt
      );
      const enqueue =
        input.kind === GitHubProjectCommandKind.Create ||
        input.kind === GitHubProjectCommandKind.CreateField
          ? githubSyncRequestQueue.enqueue
          : githubSyncRequestQueue.enqueueLatest;
      const baseValue = await readProjectValueBaseline(organizationId, input);
      const request = await enqueue(organizationId, {
        subjectKey: `project:${input.projectId}`,
        operationKey,
        kind: GitHubSyncWorkKind.PublishProject,
        actorId,
        payload: {
          command: input,
          ...(baseValue === undefined ? {} : { baseValue }),
          ...(input.kind === GitHubProjectCommandKind.Create ||
          input.kind === GitHubProjectCommandKind.CreateField
            ? {
                identityMarker: projectOperationMarker({
                  organizationId,
                  operationKey,
                }),
              }
            : {}),
          desired: nativeProjectFields(project),
          base: jsonObjectSchema.parse(mirror?.confirmed ?? {}),
        },
      });
      if (mirror) {
        await db.gitHubProjectMirror.updateMany({
          where: {
            id: mirror.id,
            organizationId,
            state: { not: GitHubIssueSyncState.Conflict },
          },
          data: { state: GitHubIssueSyncState.Pending },
        });
      }
      return Result.ok({ accepted: true as const, requestId: request.id });
    });
  },
};

function projectOperationKey(projectId: string, input: object) {
  return `project-write:${projectId}:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;
}

export function nativeProjectFields(project: {
  name: string;
  description: string | null;
  status: string;
}) {
  return {
    name: project.name,
    description: project.description ?? "",
    status: project.status,
  };
}

async function validateCommandTarget(
  db: Prisma.TransactionClient,
  organizationId: string,
  input: GitHubProjectCommand,
  mirror: Pick<GitHubProjectMirror, "ownerId"> | null
) {
  if (input.kind === GitHubProjectCommandKind.Create) {
    const repository = await db.gitHubInstallationRepository.findFirst({
      where: {
        id: input.repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true },
    });
    if (!repository) {
      return Status.Forbidden;
    }
    if (mirror && mirror.ownerId !== input.ownerId) {
      return Status.Conflict;
    }
  } else if (!mirror) {
    return Status.NotFound;
  }
  if (input.kind === GitHubProjectCommandKind.Membership) {
    const issue = await db.gitHubIssueMirror.findFirst({
      where: {
        organizationId,
        artifactId: input.artifactId,
        artifact: { organizationId },
        repository: {
          removedAt: null,
          installation: {
            organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
      },
      select: { id: true },
    });
    if (!issue) {
      return Status.Forbidden;
    }
  }
  return null;
}

export function commandOperationKey(
  command: GitHubProjectCommand,
  actorId: string,
  observedAt: Date | undefined
) {
  if (command.kind === GitHubProjectCommandKind.Create) {
    return `project-create:${command.projectId}`;
  }
  if (
    command.kind === GitHubProjectCommandKind.CreateField &&
    command.nativeFieldId
  ) {
    return `project-field-create:${command.projectId}:${command.nativeFieldId}`;
  }
  if (command.kind === GitHubProjectCommandKind.Membership) {
    return `project-membership:${command.projectId}:${command.artifactId}`;
  }
  if (
    command.kind === GitHubProjectCommandKind.SetFieldValue ||
    command.kind === GitHubProjectCommandKind.ClearFieldValue
  ) {
    return `project-field-value:${command.projectId}:${command.itemId}:${command.fieldId}`;
  }
  if (
    command.kind === GitHubProjectCommandKind.UpdateField ||
    command.kind === GitHubProjectCommandKind.DeleteField
  ) {
    return `project-field-definition:${command.projectId}:${command.fieldId}`;
  }
  return projectOperationKey(command.projectId, {
    command,
    actorId,
    base: observedAt?.toISOString(),
  });
}

export function projectOperationMarker(
  input: Pick<GitHubSyncRequest, "organizationId" | "operationKey">
) {
  return projectPublicationMarker(input.organizationId, input.operationKey);
}
