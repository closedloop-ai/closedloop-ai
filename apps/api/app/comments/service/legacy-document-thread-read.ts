import type {
  CommentThreadWithComments,
  ThreadSource,
} from "@repo/api/src/types/comment";
import type { CommentAnchorState } from "@repo/api/src/types/comment-anchor";
import type { JsonObject } from "@repo/api/src/types/common";
import type { BasicUser } from "@repo/api/src/types/user";
import { type Prisma, withDb } from "@repo/database";
import { renderMentionBody } from "@/app/comments/mention-body";
import { loadCommentAuthors } from "@/app/comments/service/comment-thread-rows";

export type DocumentThreadRead = {
  thread: CommentThreadWithComments;
  source: ThreadSource;
  anchor: Prisma.JsonValue | null;
  anchorState: CommentAnchorState | null;
};

export function readDocumentThreads(
  organizationId: string,
  where: Prisma.CommentThreadWhereInput
): Promise<DocumentThreadRead[]> {
  return withDb(async (db) => {
    const rows = await db.commentThread.findMany({
      where,
      select: documentThreadSelect,
      orderBy: { createdAt: "desc" },
    });
    const authorsById = await loadCommentAuthors(db, organizationId, rows);
    return rows.map((row) => ({
      thread: toCommentThreadWithComments(row, authorsById),
      source: row.source,
      anchor: row.anchor,
      anchorState: row.anchorState,
    }));
  });
}

const documentThreadSelect = {
  id: true,
  organizationId: true,
  source: true,
  externalId: true,
  roomId: true,
  artifactId: true,
  status: true,
  metadata: true,
  anchor: true,
  anchorState: true,
  createdAtVersion: true,
  resolvedAt: true,
  resolvedById: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  comments: {
    where: { deletedAt: null },
    select: {
      id: true,
      threadId: true,
      authorId: true,
      body: true,
      plainText: true,
      externalId: true,
      editedAt: true,
      deletedAt: true,
      createdAt: true,
      updatedAt: true,
      reactions: {
        select: {
          id: true,
          commentId: true,
          userId: true,
          emoji: true,
          createdAt: true,
        },
      },
      attachments: {
        where: { inline: false },
        select: {
          id: true,
          commentId: true,
          externalId: true,
          name: true,
          size: true,
          mimeType: true,
          url: true,
          createdAt: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  },
} as const satisfies Prisma.CommentThreadSelect;

type DocumentThreadRow = Prisma.CommentThreadGetPayload<{
  select: typeof documentThreadSelect;
}>;

function toCommentThreadWithComments(
  row: DocumentThreadRow,
  authorsById: ReadonlyMap<string, BasicUser>
): CommentThreadWithComments {
  return {
    id: row.id,
    organizationId: row.organizationId,
    source: row.source,
    externalId: row.externalId,
    roomId: row.roomId,
    artifactId: row.artifactId,
    status: row.status,
    metadata: row.metadata as JsonObject | null,
    createdAtVersion: row.createdAtVersion,
    resolvedAt: row.resolvedAt,
    resolvedById: row.resolvedById,
    createdById: row.createdById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    resolvedBy: row.resolvedById
      ? (authorsById.get(row.resolvedById) ?? null)
      : null,
    createdBy: null,
    comments: row.comments.map((c) => ({
      id: c.id,
      threadId: c.threadId,
      authorId: c.authorId,
      body: c.body as JsonObject,
      plainText: renderedPlainText(c, authorsById),
      externalId: c.externalId,
      editedAt: c.editedAt,
      deletedAt: c.deletedAt,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      author: authorsById.get(c.authorId) ?? null,
      reactions: c.reactions,
      attachments: c.attachments.map((a) => ({ ...a, commentId: c.id })),
    })),
  };
}

function renderedPlainText(
  comment: DocumentThreadRow["comments"][number],
  members: ReadonlyMap<string, BasicUser>
): string | null {
  const rendered = renderMentionBody(comment.body, comment.plainText, members);
  return rendered.mentionRanges ? rendered.text : comment.plainText;
}
