import { createHash } from "node:crypto";
import {
  type ArtifactRepositorySnapshot,
  DocumentType,
  RepositoryRole,
} from "@repo/api/src/types/document";
import type { GitHubIssuePublish } from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { githubNativeProjectMembershipService } from "./native-project-membership-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubIssueCreateIntake = {
  enqueue(organizationId: string, actorId: string, input: GitHubIssuePublish) {
    return withDb.tx(async (db) => {
      const context = await readIssueCreateContext(
        organizationId,
        actorId,
        input
      );
      if (!context) {
        return Result.err(Status.NotFound);
      }
      const existing = await db.gitHubIssueMirror.findFirst({
        where: { organizationId, artifactId: input.artifactId },
      });
      if (existing) {
        return Result.err(Status.Conflict);
      }
      const operationKey = `issue-publish:${input.artifactId}:${createHash(
        "sha256"
      )
        .update(JSON.stringify([input.repositoryId, input.issueNumber ?? null]))
        .digest("hex")}`;
      const request = await githubSyncRequestQueue.enqueue(organizationId, {
        subjectKey: input.repositoryId,
        operationKey,
        actorId,
        kind: GitHubSyncWorkKind.CreateIssue,
        payload: { ...input },
      });
      return Result.ok({ accepted: true, requestId: request.id });
    });
  },
  async enqueueNewIssue(
    organizationId: string,
    actorId: string,
    artifactId: string,
    snapshot: ArtifactRepositorySnapshot
  ) {
    const primary = snapshot.repositories.find(
      (repository) => repository.role === RepositoryRole.Primary
    );
    if (!primary) {
      return;
    }
    const repository = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          fullName: { equals: primary.fullName, mode: "insensitive" },
          removedAt: null,
          installation: {
            organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { id: true },
      })
    );
    if (!repository) {
      return;
    }
    await githubIssueCreateIntake.enqueue(organizationId, actorId, {
      artifactId,
      repositoryId: repository.id,
    });
    await githubNativeProjectMembershipService.enqueue(
      organizationId,
      actorId,
      artifactId
    );
  },
};

export function readIssueCreateContext(
  organizationId: string,
  actorId: string,
  input: GitHubIssuePublish
) {
  return withDb(async (db) => {
    const config = await db.gitHubIssueSyncConfig.findFirst({
      where: { organizationId, enabled: true },
      select: { organizationId: true },
    });
    const actor = await db.user.findFirst({
      where: { id: actorId, organizationId, active: true },
      select: { id: true },
    });
    const repository = await db.gitHubInstallationRepository.findFirst({
      where: {
        id: input.repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true, owner: true, name: true },
    });
    const artifact = await db.artifact.findFirst({
      where: {
        id: input.artifactId,
        organizationId,
        subtype: DocumentType.Feature,
      },
      include: {
        organization: { select: { slug: true } },
        document: {
          select: {
            versions: {
              orderBy: { version: "desc" },
              take: 1,
              select: { content: true },
            },
          },
        },
      },
    });
    return config && actor && repository && artifact
      ? {
          actor,
          repository,
          artifact,
          content: artifact.document?.versions[0]?.content ?? "",
        }
      : null;
  });
}
