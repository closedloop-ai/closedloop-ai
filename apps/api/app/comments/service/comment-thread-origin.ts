import type { TransactionClient } from "@repo/database";

export type ThreadOrigin = {
  rootCommentId: string;
  authorId: string;
};

export async function findThreadOrigin(
  db: Pick<TransactionClient, "commentThread">,
  input: { organizationId: string; threadId: string }
): Promise<ThreadOrigin | null> {
  const thread = await db.commentThread.findFirst({
    where: { id: input.threadId, organizationId: input.organizationId },
    select: {
      createdById: true,
      comments: {
        select: { id: true, authorId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 1,
      },
    },
  });
  const root = thread?.comments[0];
  if (!(thread && root)) {
    return null;
  }
  return {
    rootCommentId: root.id,
    authorId: thread.createdById ?? root.authorId,
  };
}
