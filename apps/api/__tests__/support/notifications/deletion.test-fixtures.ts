import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { withDb } from "@repo/database";

export function seedCopiedCommentNotification(input: {
  organizationId: string;
  recipientId: string;
  commentId: string;
  threadId: string;
}) {
  return withDb((db) =>
    db.notification.create({
      data: {
        organizationId: input.organizationId,
        recipientId: input.recipientId,
        commentId: input.commentId,
        threadId: input.threadId,
        type: NotificationType.ThreadReply,
        category: NotificationCategory.Conversation,
        source: NotificationSource.Native,
        actorKind: NotificationActorKind.User,
        payload: { snippet: "deleted confidential text", retained: true },
      },
    })
  );
}
