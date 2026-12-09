"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import { BookmarkIcon } from "lucide-react";
import { InboxReasonBadge } from "../inbox-reason-badge";
import { ThreadRow } from "../web-master-preview/inbox-v2-thread-row";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import {
  type InboxNotification,
  NotificationSource,
} from "./inbox-notifications-fixtures";
import {
  inboxLabels,
  notificationTypeLabels,
} from "./inbox-notifications-labels";
import type { InboxNotificationsState } from "./use-inbox-notifications-state";

export function InboxNotificationList({
  notifications,
  state,
}: {
  notifications: readonly InboxNotification[];
  state: InboxNotificationsState;
}) {
  return (
    <ol aria-label={inboxLabels.inboxTab} className="py-1">
      {notifications.map((notification) => (
        <li key={notification.id}>
          <ThreadRow
            archived={state.archivedIds.includes(notification.id)}
            bookmarked={state.bookmarkedIds.includes(notification.id)}
            onArchive={() => state.toggleArchived(notification.id)}
            onBookmark={() => state.toggleBookmarked(notification.id)}
            onRead={() => state.toggleRead(notification.id)}
            onReply={(body) => state.reply(notification.id, body)}
            onResolve={() => state.toggleResolved(notification.id)}
            onSelect={() => state.select(notification.id)}
            reasons={
              <NotificationReasons
                bookmarked={state.bookmarkedIds.includes(notification.id)}
                notification={notification}
              />
            }
            selected={state.selected?.id === notification.id}
            thread={notification.thread}
            view={state.filters.archived ? InboxView.Archive : InboxView.All}
          />
        </li>
      ))}
    </ol>
  );
}

function NotificationReasons({
  bookmarked,
  notification,
}: {
  bookmarked: boolean;
  notification: InboxNotification;
}) {
  return (
    <>
      <InboxReasonBadge
        label={notificationTypeLabels[notification.type]}
        type={notification.type}
      />
      {notification.source === NotificationSource.External ? (
        <Badge variant="outline">{inboxLabels.github}</Badge>
      ) : null}
      {bookmarked ? (
        <Badge variant="outline">
          <BookmarkIcon aria-hidden="true" className="fill-current" />
          {inboxLabels.bookmarked}
        </Badge>
      ) : null}
    </>
  );
}
