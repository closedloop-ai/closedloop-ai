import {
  type CommentSurface,
  ThreadSource,
  type ThreadStatus,
} from "@repo/api/src/types/comment";
import type { BasicUser } from "@repo/api/src/types/user";
import type { Prisma, TransactionClient } from "@repo/database";
import type { TimeIdCursor } from "@/lib/time-id-cursor";
import { extractBodyMentions } from "../mention-body";
import {
  storedThreadSurfaceWhere,
  threadSourceWhere,
} from "./stored-thread-surface";
import { traceCommentThreadSelect } from "./trace-comment-reply-mapper";

export const commentThreadRowSelect = {
  ...traceCommentThreadSelect,
  source: true,
  revision: true,
  anchorState: true,
  comments: {
    ...traceCommentThreadSelect.comments,
    select: {
      ...traceCommentThreadSelect.comments.select,
      githubIssueCommentMirror: {
        select: { state: true, url: true, source: true },
      },
      revision: true,
      bodyFormat: true,
      reactions: {
        select: { emoji: true, userId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      attachments: {
        where: {
          inline: false,
          OR: [
            { bucket: null, url: { not: null } },
            { uploadedAt: { not: null } },
          ],
        },
        select: { id: true, name: true, mimeType: true, size: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  },
} satisfies Prisma.CommentThreadSelect;

export type CommentThreadRow = Prisma.CommentThreadGetPayload<{
  select: typeof commentThreadRowSelect;
}>;

type ThreadRowClient = Pick<TransactionClient, "commentThread">;

type ThreadSourceScope = { sources?: readonly ThreadSource[] };

const NATIVE_THREAD_SOURCES: readonly ThreadSource[] = [ThreadSource.Native];

export type ArtifactThreadQuery = ThreadSourceScope & {
  organizationId: string;
  artifactId: string;
  surface?: CommentSurface;
  status?: ThreadStatus;
  clientId?: string;
  after?: TimeIdCursor;
  take: number;
};

export function findArtifactThreadRows(
  db: ThreadRowClient,
  query: ArtifactThreadQuery
): Promise<CommentThreadRow[]> {
  return db.commentThread.findMany({
    where: {
      organizationId: query.organizationId,
      artifactId: query.artifactId,
      ...(query.clientId ? { externalId: query.clientId } : {}),
      source: threadSourceWhere(query.sources ?? NATIVE_THREAD_SOURCES),
      ...(query.surface ? storedThreadSurfaceWhere(query.surface) : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.after ? afterCursorWhere(query.after) : {}),
    },
    select: commentThreadRowSelect,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: query.take,
  });
}

export function findArtifactThreadRow(
  db: ThreadRowClient,
  input: ThreadSourceScope & {
    organizationId: string;
    artifactId: string;
    threadId: string;
  }
): Promise<CommentThreadRow | null> {
  return db.commentThread.findFirst({
    where: {
      id: input.threadId,
      organizationId: input.organizationId,
      artifactId: input.artifactId,
      source: threadSourceWhere(input.sources ?? NATIVE_THREAD_SOURCES),
    },
    select: commentThreadRowSelect,
  });
}

export function findArtifactThreadRowForComment(
  db: ThreadRowClient,
  input: ThreadSourceScope & {
    organizationId: string;
    artifactId: string;
    commentId: string;
  }
): Promise<CommentThreadRow | null> {
  return db.commentThread.findFirst({
    where: {
      organizationId: input.organizationId,
      artifactId: input.artifactId,
      source: threadSourceWhere(input.sources ?? NATIVE_THREAD_SOURCES),
      comments: { some: { id: input.commentId, deletedAt: null } },
    },
    select: commentThreadRowSelect,
  });
}

export async function loadCommentAuthors(
  client: Pick<TransactionClient, "user">,
  organizationId: string,
  rows: readonly {
    resolvedById: string | null;
    comments: readonly { authorId: string; body: unknown }[];
  }[]
): Promise<Map<string, BasicUser>> {
  const userIds = new Set<string>();
  for (const row of rows) {
    for (const comment of row.comments) {
      userIds.add(comment.authorId);
      for (const mentionedId of extractBodyMentions(comment.body)) {
        userIds.add(mentionedId);
      }
    }
    if (row.resolvedById) {
      userIds.add(row.resolvedById);
    }
  }
  const authorIds = [...userIds];
  if (authorIds.length === 0) {
    return new Map();
  }
  const authors = await client.user.findMany({
    where: {
      organizationId,
      id: { in: authorIds },
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      avatarUrl: true,
    },
  });
  return new Map(authors.map((author) => [author.id, author]));
}

export function afterCursorWhere(
  after: TimeIdCursor
): Prisma.CommentThreadWhereInput {
  const createdAt = new Date(after.ms);
  return {
    OR: [{ createdAt: { gt: createdAt } }, { createdAt, id: { gt: after.id } }],
  };
}
