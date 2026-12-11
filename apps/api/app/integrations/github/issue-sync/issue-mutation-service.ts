import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { normalizePullRequestLabelName } from "@repo/api/src/types/pull-request-label";
import { Prisma, withDb } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { jsonObjectSchema } from "@/lib/json-schema";
import {
  type GitHubSyncRequestIntent,
  githubSyncRequestQueue,
} from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubIssueMutationService = {
  async enqueueMany(
    organizationId: string,
    artifactIds: string[],
    actorId: string
  ) {
    if (!artifactIds.length) {
      return;
    }
    return await withDb.tx(async (tx) => {
      for (const ids of chunksOf([...new Set(artifactIds)], 200)) {
        const mirrors = await tx.gitHubIssueMirror.findMany({
          where: publishableMirrorWhere(organizationId, { in: ids }),
          select: publishIssueMirrorSelect(organizationId),
        });
        await githubSyncRequestQueue.enqueueLatestMany(
          organizationId,
          mirrors.map((mirror) => publishIssueIntent(mirror, actorId))
        );
        await tx.gitHubIssueMirror.updateMany({
          where: {
            organizationId,
            id: { in: mirrors.map((row) => row.id) },
            conflict: { equals: Prisma.DbNull },
          },
          data: { state: GitHubIssueSyncState.Pending },
        });
      }
    });
  },
  enqueue(organizationId: string, artifactId: string, actorId: string | null) {
    return withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: publishableMirrorWhere(organizationId, artifactId),
        select: publishIssueMirrorSelect(organizationId),
      });
      if (!mirror) {
        return;
      }
      await githubSyncRequestQueue.enqueueLatest(
        organizationId,
        publishIssueIntent(mirror, actorId ?? undefined)
      );
      await db.gitHubIssueMirror.updateMany({
        where: {
          id: mirror.id,
          organizationId,
          conflict: { equals: Prisma.DbNull },
        },
        data: { state: GitHubIssueSyncState.Pending },
      });
    });
  },
};

function publishableMirrorWhere(
  organizationId: string,
  artifactId: Prisma.GitHubIssueMirrorWhereInput["artifactId"]
): Prisma.GitHubIssueMirrorWhereInput {
  return {
    organizationId,
    artifactId,
    AND: [sourceVisibleIssueMirrorWhere(organizationId)],
    organization: { githubIssueSyncConfig: { enabled: true } },
  };
}

function publishIssueMirrorSelect(organizationId: string) {
  return {
    id: true,
    artifactId: true,
    repositoryId: true,
    confirmed: true,
    artifact: {
      select: {
        name: true,
        status: true,
        assigneeId: true,
        document: {
          select: {
            versions: {
              orderBy: { version: "desc" },
              take: 1,
              select: { content: true },
            },
          },
        },
        tagArtifacts: {
          where: { tag: { organizationId } },
          select: { tag: { select: { name: true } } },
        },
      },
    },
  } satisfies Prisma.GitHubIssueMirrorSelect;
}

type PublishIssueMirror = Prisma.GitHubIssueMirrorGetPayload<{
  select: ReturnType<typeof publishIssueMirrorSelect>;
}>;

function publishIssueIntent(
  mirror: PublishIssueMirror,
  actorId: string | undefined
): GitHubSyncRequestIntent {
  return {
    operationKey: `issue-write:${mirror.artifactId}`,
    subjectKey: mirror.repositoryId,
    actorId,
    kind: GitHubSyncWorkKind.PublishIssue,
    payload: {
      artifactId: mirror.artifactId,
      desired: {
        title: mirror.artifact.name,
        status: mirror.artifact.status,
        assigneeId: mirror.artifact.assigneeId,
        body: mirror.artifact.document?.versions[0]?.content ?? "",
        labels: mirror.artifact.tagArtifacts.map((row) =>
          normalizePullRequestLabelName(row.tag.name)
        ),
      },
      base: jsonObjectSchema.parse(mirror.confirmed),
    },
  };
}
