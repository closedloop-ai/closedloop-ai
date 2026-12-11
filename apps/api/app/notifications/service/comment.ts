import { GitHubActorType } from "@repo/api/src/types/github-actor";
import {
  ArtifactSubscriptionLevel,
  NotificationActorKind,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { Prisma, ThreadSource, type TransactionClient } from "@repo/database";
import pLimit from "p-limit";
import { z } from "zod";
import { extractBodyMentions } from "@/app/comments/mention-body";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { isNotificationEnabled } from "./preferences";
import { type NotificationWrite, writeNotifications } from "./write";

export type CommentWrittenInput = {
  organizationId: string;
  commentId: string;
  actorId?: string;
  mentionedUserIds?: readonly string[];
  previousMentionedUserIds?: readonly string[];
  isEdit?: boolean;
  artifactId?: string;
  threadId?: string;
  isRoot?: boolean;
};

export type RecordCommentCreatedInput = Pick<
  CommentWrittenInput,
  "organizationId" | "commentId"
> & { artifactId: string; threadId: string; actorId: string; isRoot: boolean };

export async function commentWritten(
  tx: TransactionClient,
  input: CommentWrittenInput
): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT c.id FROM comments c
    JOIN comment_threads t ON t.id = c.thread_id
    WHERE c.id = ${input.commentId}::uuid AND t.organization_id = ${input.organizationId}::uuid
      AND c.deleted_at IS NULL FOR UPDATE OF c`);
  const comment = await readComment(tx, input);
  if (!comment) {
    return;
  }
  if (
    input.isRoot !== undefined &&
    input.isRoot !== (comment.thread.comments[0]?.id === comment.id)
  ) {
    return;
  }
  const external = comment.thread.source === ThreadSource.GITHUB;
  if (
    isBotAuthored(
      external,
      comment.githubProjection?.externalAuthor?.providerDetail
    )
  ) {
    return;
  }
  const actorId = input.actorId ?? comment.authorId;
  const mentions = new Set(
    input.mentionedUserIds ?? extractBodyMentions(comment.body)
  );
  const previous = new Set(input.previousMentionedUserIds ?? []);
  const newMentions = new Set([...mentions].filter((id) => !previous.has(id)));
  const [artifactSubscriptions, threadSubscriptions, priorMentions] =
    await Promise.all([
      tx.artifactSubscription.findMany({
        where: {
          organizationId: input.organizationId,
          artifactId: comment.thread.artifactId,
        },
      }),
      tx.threadSubscription.findMany({
        where: {
          organizationId: input.organizationId,
          threadId: comment.threadId,
        },
      }),
      tx.notification.findMany({
        where: {
          organizationId: input.organizationId,
          threadId: comment.threadId,
          type: NotificationType.Mention,
        },
        select: { recipientId: true },
      }),
    ]);
  const artifactLevels = new Map(
    artifactSubscriptions.map((row) => [row.userId, row.level])
  );
  const threadMembers = new Set(threadSubscriptions.map((row) => row.userId));
  const mentionMembers = new Set(priorMentions.map((row) => row.recipientId));
  const recipients = await tx.user.findMany({
    where: {
      organizationId: input.organizationId,
      active: true,
      id: {
        in: [
          ...new Set([
            ...newMentions,
            ...artifactLevels.keys(),
            ...threadMembers,
            ...mentionMembers,
          ]),
        ],
        not: actorId,
      },
    },
    select: { id: true },
  });
  const preferences = await readInIdChunks(
    recipients.map(({ id }) => id),
    (userIds) =>
      tx.notificationPreference.findMany({
        where: {
          organizationId: input.organizationId,
          userId: { in: userIds },
          OR: [
            { scopeId: null },
            { scopeId: comment.thread.artifact.projectId },
          ],
        },
      }),
    pLimit(1)
  );
  const writes: NotificationWrite[] = [];
  for (const { id: recipientId } of recipients) {
    const type = selectCommentNotificationType({
      mentioned: newMentions.has(recipientId),
      priorMention: mentionMembers.has(recipientId),
      level: artifactLevels.get(recipientId),
      inThread: threadMembers.has(recipientId),
      isEdit: input.isEdit ?? false,
      enabled: (candidate) =>
        isNotificationEnabled(
          preferences,
          recipientId,
          candidate,
          comment.thread.artifact.projectId
        ),
    });
    if (!type) {
      continue;
    }
    const occurredAt = input.isEdit ? comment.updatedAt : comment.createdAt;
    writes.push({
      organizationId: input.organizationId,
      recipientId,
      type,
      source: external
        ? NotificationSource.External
        : NotificationSource.Native,
      artifactId: comment.thread.artifactId,
      artifactType: comment.thread.artifact.type,
      projectId: comment.thread.artifact.projectId,
      threadId: comment.threadId,
      commentId: comment.id,
      actorId,
      actorKind: external
        ? NotificationActorKind.External
        : NotificationActorKind.User,
      occurredAt,
      payload: {
        snippet: comment.plainText?.slice(0, 140) ?? "",
        ...(newMentions.has(recipientId)
          ? { latestMentionedAt: occurredAt.toISOString() }
          : {}),
      },
    });
  }
  await writeNotifications(tx, writes);
}

export function selectCommentNotificationType(input: {
  mentioned: boolean;
  priorMention: boolean;
  level?: ArtifactSubscriptionLevel;
  inThread: boolean;
  isEdit: boolean;
  enabled: (type: NotificationType) => boolean;
}): NotificationType | null {
  if (input.mentioned) {
    return NotificationType.Mention;
  }
  if (input.isEdit) {
    return null;
  }
  if (input.priorMention) {
    return NotificationType.Mention;
  }
  if (input.level === ArtifactSubscriptionLevel.MentionsOnly) {
    return null;
  }
  if (
    input.level === ArtifactSubscriptionLevel.Subscribed &&
    input.enabled(NotificationType.SubscribedArtifactComment)
  ) {
    return NotificationType.SubscribedArtifactComment;
  }
  if (input.inThread && input.enabled(NotificationType.ThreadReply)) {
    return NotificationType.ThreadReply;
  }
  return null;
}

const externalActorDetail = z.object({
  actorType: z.nativeEnum(GitHubActorType).optional(),
});

function readComment(tx: TransactionClient, input: CommentWrittenInput) {
  return tx.comment.findFirst({
    where: {
      id: input.commentId,
      deletedAt: null,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(input.isRoot === undefined ? {} : { authorId: input.actorId }),
      thread: {
        organizationId: input.organizationId,
        ...(input.artifactId ? { artifactId: input.artifactId } : {}),
      },
    },
    include: {
      thread: {
        include: {
          artifact: true,
          comments: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            take: 1,
            select: { id: true },
          },
        },
      },
      githubProjection: { include: { externalAuthor: true } },
    },
  });
}

function isBotAuthored(external: boolean, providerDetail: unknown): boolean {
  return (
    external &&
    externalActorDetail.safeParse(providerDetail).data?.actorType ===
      GitHubActorType.Bot
  );
}
