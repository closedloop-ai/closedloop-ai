"use client";

import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { cn } from "@repo/design-system/lib/utils";
import { BookmarkIcon, CheckIcon } from "lucide-react";
import { useState } from "react";
import { CommentAuthorInset } from "../../../shared/components/comments/comments-pane-header-row";
import { formatDateTimeOrFallback } from "../../../shared/lib/date-utils";
import { InboxReasonBadge } from "../inbox-reason-badge";
import { getPrimaryThreadMessage } from "../web-master-preview/inbox-v2-model";
import { artifactIcons } from "../web-master-preview/inbox-v2-preview";
import {
  ThreadComposer,
  ThreadRowActions,
} from "../web-master-preview/inbox-v2-thread-row";
import type {
  Thread,
  ThreadMessage,
} from "../web-master-preview/inbox-v2-threads";
import {
  type InboxNotification,
  isViewerMessage,
  NotificationSource,
} from "./inbox-notifications-fixtures";
import {
  inboxLabels,
  notificationTypeLabels,
} from "./inbox-notifications-labels";
import type { InboxNotificationsState } from "./use-inbox-notifications-state";

export function InboxNotificationRow({
  notification,
  state,
}: {
  notification: InboxNotification;
  state: InboxNotificationsState;
}) {
  const { thread } = notification;
  const selected = state.selected?.id === notification.id;
  const archived = state.archivedIds.includes(notification.id);
  const bookmarked = state.bookmarkedIds.includes(notification.id);
  const latest = latestMessage(thread);
  const collapsedResolved = thread.resolved && !selected;
  const tone = thread.unread && !thread.resolved ? "bg-card" : "bg-muted/40";
  const stackDepth =
    selected || thread.resolved ? 0 : Math.min(thread.replies.length, 2);
  return (
    <div
      className={cn(
        "relative mx-3 my-3",
        stackDepth === 1 && "mb-4",
        stackDepth === 2 && "mb-5"
      )}
    >
      <article
        className={cn(
          "group relative rounded-lg border transition-colors",
          tone,
          selected && "border-blue-200 bg-blue-50 shadow-xs"
        )}
        data-resolved={thread.resolved ? "true" : "false"}
        data-stacked={stackDepth ? "true" : "false"}
        data-thread-id={thread.id}
        data-unread={thread.unread ? "true" : "false"}
      >
        <button
          aria-expanded={selected}
          aria-label={`${thread.artifactId} ${thread.artifactTitle}, ${notificationTypeLabels[notification.type]} from ${latest.author}${thread.resolved ? `, ${inboxLabels.resolved}` : ""}`}
          className={cn(
            "w-full px-4 text-left focus-visible:ring-inset",
            collapsedResolved ? "py-2.5" : "py-3.5",
            CHIP_FOCUS_RING_CLASS
          )}
          onClick={() =>
            selected ? state.clearSelection() : state.select(notification.id)
          }
          type="button"
        >
          {collapsedResolved ? (
            <ResolvedRowSummary notification={notification} />
          ) : (
            <RowSummary
              bookmarked={bookmarked}
              notification={notification}
              selected={selected}
            />
          )}
        </button>
        <ThreadRowActions
          archived={archived}
          bookmarked={bookmarked}
          onArchive={() => state.toggleArchived(notification.id)}
          onBookmark={() => state.toggleBookmarked(notification.id)}
          onRead={() => state.toggleRead(notification.id)}
          onResolve={() => state.toggleResolved(notification.id)}
          raised
          thread={thread}
        />
        <div
          className={cn(
            "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
            selected ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          )}
          inert={!selected}
        >
          <div className="min-h-0 overflow-hidden">
            <NotificationDetail notification={notification} state={state} />
          </div>
        </div>
      </article>
      {stackDepth ? <ThreadStack depth={stackDepth} tone={tone} /> : null}
    </div>
  );
}

function RowSummary({
  bookmarked,
  notification,
  selected,
}: {
  bookmarked: boolean;
  notification: InboxNotification;
  selected: boolean;
}) {
  const { thread } = notification;
  const ArtifactIcon = artifactIcons[thread.artifactType];
  const latest = latestMessage(thread);
  const replyCount = thread.resolved ? 0 : shownReplyCount(notification);
  const newDot = showsNewDot(notification, selected);
  const emphasis = thread.unread && !thread.resolved;
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-lg">
        <ArtifactIcon className="size-4 shrink-0 text-muted-foreground" />
        <span
          className={cn(
            "shrink-0",
            emphasis ? "font-semibold" : "text-muted-foreground"
          )}
        >
          {thread.artifactId}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            emphasis ? "font-semibold" : "text-muted-foreground"
          )}
        >
          {thread.artifactTitle}
        </span>
        <span className="shrink-0 text-muted-foreground text-xs">
          {latest.time}
        </span>
        {newDot ? (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-primary"
          />
        ) : null}
      </span>
      <span className="mt-2.5 flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <InboxReasonBadge
            label={notificationTypeLabels[notification.type]}
            type={notification.type}
          />
          {notification.source === NotificationSource.External ? (
            <Badge variant="outline">{inboxLabels.github}</Badge>
          ) : null}
          {thread.resolved ? <ResolvedBadge /> : null}
          {replyCount ? (
            <Badge variant="secondary">
              {replyCount} {replyCount === 1 ? "reply" : "replies"}
            </Badge>
          ) : null}
        </span>
        {bookmarked ? (
          <BookmarkIcon
            aria-label={inboxLabels.bookmarked}
            className="size-4 shrink-0 fill-current text-primary"
            role="img"
          />
        ) : null}
      </span>
      {selected ? null : (
        <LastMessagePreview message={latest} unread={thread.unread} />
      )}
    </>
  );
}

function ResolvedRowSummary({
  notification,
}: {
  notification: InboxNotification;
}) {
  const { thread } = notification;
  const ArtifactIcon = artifactIcons[thread.artifactType];
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
      <ArtifactIcon className="size-4 shrink-0" />
      <span className="shrink-0 text-base">{thread.artifactId}</span>
      <span className="min-w-0 flex-1 truncate text-base">
        {thread.artifactTitle}
      </span>
      {notification.source === NotificationSource.External ? (
        <Badge variant="outline">{inboxLabels.github}</Badge>
      ) : null}
      <ResolvedBadge />
      <span className="shrink-0 text-xs">{latestMessage(thread).time}</span>
    </span>
  );
}

function ResolvedBadge() {
  return (
    <Badge variant="outline">
      <CheckIcon aria-hidden="true" />
      {inboxLabels.resolved}
    </Badge>
  );
}

function ThreadStack({ depth, tone }: { depth: number; tone: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-x-2 top-full h-1 rounded-b-md border border-t-0 shadow-xs",
          tone
        )}
      />
      {depth > 1 ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute inset-x-4 top-full mt-1 h-1 rounded-b-md border border-t-0 shadow-xs",
            tone
          )}
        />
      ) : null}
    </>
  );
}

function NotificationDetail({
  notification,
  state,
}: {
  notification: InboxNotification;
  state: InboxNotificationsState;
}) {
  const { thread } = notification;
  const [showEarlier, setShowEarlier] = useState(false);
  const messages = [getPrimaryThreadMessage(thread, true), ...thread.replies];
  const fresh = messages.map((message) =>
    isNewMessage(message, notification.lastReadAt)
  );
  const firstNew = fresh.indexOf(true);
  const hiddenEnd = firstNew === -1 ? messages.length - 1 : firstNew;
  const collapsed =
    !showEarlier && messages.length > LONG_THREAD_COMMENTS && hiddenEnd > 1;
  return (
    <div className="border-t">
      <ol className="space-y-4 px-4 pt-4">
        {messages.map((message, position) => {
          if (collapsed && position > 0 && position < hiddenEnd) {
            return position === 1 ? (
              <li key="earlier">
                <Button
                  className="w-full"
                  onClick={() => setShowEarlier(true)}
                  size="sm"
                  variant="outline"
                >
                  {inboxLabels.showEarlierComments(hiddenEnd - 1)}
                </Button>
              </li>
            ) : null;
          }
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only list, position is the identity
              key={position}
            >
              <InboxComment
                earlier={!fresh[position]}
                fresh={fresh[position]}
                message={message}
              />
            </li>
          );
        })}
      </ol>
      <div className="mt-4">
        <ThreadComposer
          onReply={(body) => state.reply(notification.id, body)}
          onResolve={() => state.toggleResolved(notification.id)}
          resolved={thread.resolved}
          textareaClassName="bg-background"
        />
      </div>
    </div>
  );
}

function InboxComment({
  earlier,
  fresh,
  message,
}: {
  earlier: boolean;
  fresh: boolean;
  message: ThreadMessage;
}) {
  return (
    <div className="relative" data-new={fresh ? "true" : "false"}>
      {fresh ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-0 -left-2.5 w-0.5 rounded-full bg-primary"
        />
      ) : null}
      <div
        className={cn("flex min-w-0 items-center", CommentAuthorInset.Root.gap)}
      >
        <PersonAvatar
          className={cn("size-7 shrink-0", earlier && "opacity-70")}
          fallbackClassName="text-xs"
          initials={message.initials}
          name={message.author}
        />
        <div className="min-w-0">
          <div
            className={cn(
              "truncate font-medium text-sm",
              earlier && "text-muted-foreground"
            )}
          >
            {message.author}
          </div>
          <div className="text-muted-foreground text-xs">
            {formatDateTimeOrFallback(message.createdAt, {
              fallback: message.time,
            })}
          </div>
        </div>
      </div>
      <p
        className={cn(
          "mt-1 text-base leading-5",
          CommentAuthorInset.Root.body,
          earlier && "text-muted-foreground"
        )}
      >
        {message.body}
      </p>
    </div>
  );
}

function latestMessage(thread: Thread): ThreadMessage {
  return thread.replies.at(-1) ?? getPrimaryThreadMessage(thread, true);
}

function LastMessagePreview({
  message,
  unread,
}: {
  message: ThreadMessage;
  unread: boolean;
}) {
  return (
    <span className="mt-3 flex items-start gap-2 border-t pt-3">
      <PersonAvatar
        className="size-5 shrink-0"
        decorative
        fallbackClassName="text-[9px]"
        initials={message.initials}
        name={message.author}
      />
      <span
        className={cn(
          "line-clamp-2 min-w-0 flex-1 text-base leading-5",
          unread ? "text-foreground" : "text-muted-foreground"
        )}
      >
        <strong className="font-medium">{message.author}</strong> {message.body}
      </span>
    </span>
  );
}

const LONG_THREAD_COMMENTS = 10;

function isNewMessage(message: ThreadMessage, lastReadAt: string): boolean {
  if (!message.createdAt || isViewerMessage(message)) {
    return false;
  }
  return Date.parse(message.createdAt) > Date.parse(lastReadAt);
}

function shownReplyCount({ lastReadAt, thread }: InboxNotification): number {
  return thread.replies.filter((reply) => isNewMessage(reply, lastReadAt))
    .length;
}

function showsNewDot(
  { lastReadAt, thread }: InboxNotification,
  selected: boolean
): boolean {
  if (thread.resolved) {
    return false;
  }
  if (thread.unread) {
    return true;
  }
  return (
    selected &&
    [getPrimaryThreadMessage(thread, true), ...thread.replies].some((message) =>
      isNewMessage(message, lastReadAt)
    )
  );
}
