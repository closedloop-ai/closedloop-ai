import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { Prisma, type TransactionClient } from "@repo/database";
import { extractCommentMentions } from "@/app/comments/mention-body";
import { chunksOf } from "@/lib/chunks-of";
import { isUuid } from "@/lib/is-uuid";
import { isRecord } from "@/lib/type-guards";

export async function recordCommentParticipants(
  tx: TransactionClient,
  organizationId: string,
  participants: readonly { threadId: string; userId: string }[]
): Promise<void> {
  if (participants.length === 0) {
    return;
  }
  await persistCommentParticipants(tx, organizationId, participants);
}

export async function recordCreatedCommentParticipants(
  tx: TransactionClient,
  organizationId: string,
  commentIds: readonly string[]
): Promise<void> {
  if (commentIds.length === 0) {
    return;
  }
  for (const ids of chunksOf(commentIds, 1000)) {
    const comments = await tx.comment.findMany({
      where: {
        id: { in: [...ids] },
        deletedAt: null,
        thread: { organizationId },
      },
      select: {
        threadId: true,
        authorId: true,
        body: true,
        bodyFormat: true,
        githubProjection: {
          select: { externalAuthor: { select: { providerDetail: true } } },
        },
      },
    });
    await persistCommentParticipants(
      tx,
      organizationId,
      comments
        .filter((comment) => {
          const detail =
            comment.githubProjection?.externalAuthor?.providerDetail;
          return !(
            isRecord(detail) && detail.actorType === GitHubActorType.Bot
          );
        })
        .flatMap((comment) =>
          [
            comment.authorId,
            ...extractCommentMentions(comment.body, comment.bodyFormat),
          ].map((userId) => ({ threadId: comment.threadId, userId }))
        )
    );
  }
}

async function persistCommentParticipants(
  tx: TransactionClient,
  organizationId: string,
  participants: readonly { threadId: string; userId: string }[]
): Promise<void> {
  for (const batch of chunksOf(
    participants.filter(({ userId }) => isUuid(userId)),
    1000
  )) {
    await tx.$executeRaw(Prisma.sql`INSERT INTO thread_subscriptions (organization_id, user_id, thread_id)
      SELECT DISTINCT ${organizationId}::uuid, u.id, t.id
      FROM (VALUES ${Prisma.join(batch.map(({ threadId, userId }) => Prisma.sql`(${threadId}::uuid, ${userId}::uuid)`))}) AS p(thread_id, user_id)
      JOIN users u ON u.id = p.user_id AND u.organization_id = ${organizationId}::uuid AND u.active = true
      JOIN comment_threads t ON t.id = p.thread_id AND t.organization_id = u.organization_id
      ON CONFLICT (user_id, thread_id) DO NOTHING`);
  }
}
