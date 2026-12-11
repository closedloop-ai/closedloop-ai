import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CommentSurface,
  CommentTargetType,
  ThreadSource,
  ThreadStatus,
} from "@repo/api/src/types/comment";
import { CommentAnchorState } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { Prisma } from "@repo/database";
import type { gitHubIssueCommentPayloadSchema } from "@repo/github/issues";
import type { z } from "zod";
import { githubMarkdownCommentBodyFields } from "@/app/comments/github-markdown-comment-body";
import { commitThreadChanges } from "../comment-command-pipeline";
import { ThreadChangeKind } from "../comment-thread-signal";
import { commentAnchorToStoredJson } from "../trace-comment-anchor-json";
import { buildTraceCommentMetadata } from "../trace-comment-metadata";

export async function persistImportedIssueComment(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    artifactId: string;
    source: z.infer<typeof gitHubIssueCommentPayloadSchema>;
    authorId: string;
    existingCommentId?: string;
    deleted?: boolean;
  }
) {
  const { source } = input;
  const data = {
    ...githubMarkdownCommentBodyFields(source.body),
    plainText: source.body,
    ...(input.deleted ? { deletedAt: new Date() } : {}),
    editedAt: new Date(source.updated_at),
  };
  if (input.existingCommentId) {
    const comment = await db.comment.update({
      where: {
        id: input.existingCommentId,
        thread: {
          organizationId: input.organizationId,
          artifactId: input.artifactId,
        },
      },
      data: { ...data, revision: { increment: 1 } },
      select: { id: true, threadId: true },
    });
    return { commentId: comment.id, threadId: comment.threadId };
  }
  const thread = await db.commentThread.create({
    data: {
      organizationId: input.organizationId,
      artifactId: input.artifactId,
      source: ThreadSource.Github,
      status: ThreadStatus.Open,
      anchorState: CommentAnchorState.Anchored,
      anchor: commentAnchorToStoredJson({ kind: CommentAnchorKind.Artifact }),
      createdById: input.authorId,
      metadata: buildTraceCommentMetadata({
        artifactId: input.artifactId,
        target: { type: CommentTargetType.Document, id: input.artifactId },
        surface: CommentSurface.DocumentDetail,
      }),
      comments: {
        create: {
          ...data,
          authorId: input.authorId,
          createdAt: new Date(source.created_at),
          externalId: `github-issue:${input.organizationId}:${source.id}`,
        },
      },
    },
    select: { id: true, comments: { select: { id: true } } },
  });
  return { threadId: thread.id, commentId: thread.comments[0].id };
}

export async function applyRemoteIssueCommentConflict(
  db: Prisma.TransactionClient,
  input: {
    organizationId: string;
    artifactId: string;
    commentId: string;
    threadId: string;
    body: string;
    deleted: boolean;
  }
) {
  await db.comment.updateMany({
    where: {
      id: input.commentId,
      thread: {
        organizationId: input.organizationId,
        artifactId: input.artifactId,
      },
    },
    data: {
      ...githubMarkdownCommentBodyFields(input.body),
      plainText: input.body,
      deletedAt: input.deleted ? new Date() : null,
      editedAt: new Date(),
      revision: { increment: 1 },
    },
  });
  await commitThreadChanges(db, {
    target: {
      organizationId: input.organizationId,
      artifactId: input.artifactId,
      artifactType: ArtifactType.Document,
    },
    outboundSyncProvider: null,
    changes: [{ threadId: input.threadId, kind: ThreadChangeKind.Updated }],
  });
}
