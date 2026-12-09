import { createHash } from "node:crypto";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import {
  GitHubIssueSyncState,
  GitHubSyncConflictChoice,
  type GitHubSyncConflictResolution,
  GitHubSyncSubjectKind,
  gitHubSyncConflictSchema,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import { lockDocumentRows } from "@/app/documents/document-row-lock";
import { documentVersionService } from "@/app/documents/document-version-service";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { githubIssueCommentConflictService } from "./comment-conflict-service";
import { githubIssueMetadataService } from "./issue-metadata-service";
import { githubIssueMutationService } from "./issue-mutation-service";
import { githubProjectFieldResolutionService } from "./project-field-resolution-service";
import { githubProjectMutationService } from "./project-mutation-service";
import { resolveProjectValuePublicationConflicts } from "./project-value-publication-conflicts";

export const githubSyncConflictService = {
  read(organizationId: string, kind: GitHubSyncSubjectKind, id: string) {
    return withDb.tx(async (db) => {
      const mirror = await readMirror(db, organizationId, kind, id);
      return mirror ? conflictDto(kind, id, mirror) : null;
    });
  },
  resolve(
    organizationId: string,
    actorId: string,
    kind: GitHubSyncSubjectKind,
    id: string,
    input: GitHubSyncConflictResolution
  ) {
    return withDb.tx(
      async (
        db
      ): Promise<Result<boolean, { code: string; status: StatusCode }>> => {
        if (kind === GitHubSyncSubjectKind.Project) {
          const source = await readMirror(db, organizationId, kind, id);
          if (source) {
            await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${organizationId}:${source.nodeId}`},0::bigint))`;
          }
        }
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${organizationId}:${kind}:${id}`}, 0::bigint))`;
        if (kind === GitHubSyncSubjectKind.Issue) {
          await lockDocumentRows(db, [id], organizationId);
        } else {
          await db.$executeRaw`SELECT id FROM projects WHERE id=${id}::uuid AND organization_id=${organizationId}::uuid FOR UPDATE`;
        }
        const mirror = await readMirror(db, organizationId, kind, id);
        if (!mirror) {
          return Result.err({ code: "not_found", status: Status.NotFound });
        }
        const current = conflictDto(kind, id, mirror);
        if (current.revision !== input.expectedRevision) {
          return Result.err({
            code: "stale_conflict",
            status: Status.Conflict,
          });
        }
        const fields = Object.keys(current.fields);
        if (
          fields.length !== Object.keys(input.choices).length ||
          fields.some((field) => !(field in input.choices))
        ) {
          return Result.err({
            code: "incomplete_resolution",
            status: Status.BadRequest,
          });
        }
        const values: Prisma.JsonObject = {};
        const confirmed = { ...(mirror.confirmed as Prisma.JsonObject) };
        for (const field of fields) {
          const conflict = current.fields[field];
          const chosen =
            input.choices[field] === GitHubSyncConflictChoice.Github
              ? conflict.remote
              : conflict.local;
          values[field] = chosen;
          confirmed[field] = conflict.remote;
        }
        if (kind === GitHubSyncSubjectKind.Project) {
          if (
            !(await resolveProjectValuePublicationConflicts(
              organizationId,
              id,
              actorId,
              input.choices,
              current.fields
            ))
          ) {
            return Result.err({
              code: "stale_conflict",
              status: Status.Conflict,
            });
          }
          await githubProjectFieldResolutionService.resolveQueuedConflicts(
            organizationId,
            actorId,
            id,
            input.choices
          );
          await writeResolvedProject(db, organizationId, id, values);
          await db.gitHubProjectMirror.updateMany({
            where: { organizationId, projectId: id },
            data: {
              confirmed,
              conflict: Prisma.DbNull,
              state: GitHubIssueSyncState.Pending,
            },
          });
          await githubProjectMutationService.enqueue(
            organizationId,
            id,
            actorId
          );
          return Result.ok(true);
        }
        const commentResolved =
          await githubIssueCommentConflictService.resolveQueuedConflicts(
            organizationId,
            actorId,
            id,
            input.choices
          );
        if (!commentResolved) {
          return Result.err({
            code: "stale_conflict",
            status: Status.Conflict,
          });
        }
        await githubIssueMetadataService.resolveQueuedConflicts(
          organizationId,
          actorId,
          id,
          input.choices
        );
        await writeResolvedIssue(db, organizationId, actorId, id, values);
        await db.gitHubIssueMirror.updateMany({
          where: {
            organizationId,
            artifactId: id,
            AND: [sourceVisibleIssueMirrorWhere(organizationId)],
          },
          data: {
            confirmed,
            conflict: Prisma.DbNull,
            state: GitHubIssueSyncState.Pending,
          },
        });
        await githubIssueMutationService.enqueue(organizationId, id, actorId);
        return Result.ok(true);
      }
    );
  },
};

async function readMirror(
  db: Prisma.TransactionClient,
  organizationId: string,
  kind: GitHubSyncSubjectKind,
  id: string
) {
  if (kind === GitHubSyncSubjectKind.Issue) {
    const mirror = await db.gitHubIssueMirror.findFirst({
      where: {
        organizationId,
        artifactId: id,
        AND: [sourceVisibleIssueMirrorWhere(organizationId)],
      },
      include: { artifact: { select: { updatedAt: true } } },
    });
    return mirror
      ? { ...mirror, nativeUpdatedAt: mirror.artifact.updatedAt }
      : null;
  }
  const mirror = await db.gitHubProjectMirror.findFirst({
    where: {
      organizationId,
      projectId: id,
      installation: { organizationId, status: GitHubInstallationStatus.Active },
    },
    include: { project: { select: { updatedAt: true } } },
  });
  return mirror
    ? { ...mirror, nativeUpdatedAt: mirror.project.updatedAt }
    : null;
}

function conflictDto(
  kind: GitHubSyncSubjectKind,
  id: string,
  mirror: {
    conflict: Prisma.JsonValue;
    observedAt: Date;
    nativeUpdatedAt: Date;
  }
) {
  return gitHubSyncConflictSchema.parse({
    kind,
    id,
    fields: mirror.conflict ?? {},
    revision: createHash("sha256")
      .update(
        JSON.stringify([
          mirror.conflict,
          mirror.observedAt,
          mirror.nativeUpdatedAt,
        ])
      )
      .digest("hex"),
  });
}

async function writeResolvedIssue(
  db: Prisma.TransactionClient,
  organizationId: string,
  actorId: string,
  id: string,
  values: Prisma.JsonObject
) {
  await db.artifact.updateMany({
    where: { id, organizationId },
    data: {
      ...(values.assigneeId === null || typeof values.assigneeId === "string"
        ? { assigneeId: values.assigneeId }
        : {}),
      ...(typeof values.title === "string" ? { name: values.title } : {}),
      ...(typeof values.status === "string"
        ? { status: values.status as ArtifactStatus }
        : {}),
    },
  });
  if (typeof values.body === "string") {
    await documentVersionService.createVersion(
      id,
      organizationId,
      actorId,
      values.body,
      undefined,
      { sourceIssueImport: true }
    );
  }
}

async function writeResolvedProject(
  db: Prisma.TransactionClient,
  organizationId: string,
  id: string,
  values: Prisma.JsonObject
) {
  await db.project.updateMany({
    where: { id, organizationId },
    data: {
      ...(typeof values.name === "string" ? { name: values.name } : {}),
      ...(typeof values.description === "string"
        ? { description: values.description }
        : {}),
      ...(Object.values(ProjectStatus).includes(values.status as ProjectStatus)
        ? { status: values.status as ProjectStatus }
        : {}),
    },
  });
}
