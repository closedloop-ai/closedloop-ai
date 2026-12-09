"use client";

import { ActivityEntry } from "@repo/app/documents/components/artifact-activity/activity-entry";
import {
  Avatar,
  AvatarFallback,
  avatarInitial,
} from "@repo/design-system/components/ui/avatar";
import { Badge } from "@repo/design-system/components/ui/badge";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { cn } from "@repo/design-system/lib/utils";
import {
  BookmarkIcon,
  BotIcon,
  ChevronRightIcon,
  FolderIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";
import { artifactIcons } from "../web-master-preview/inbox-v2-preview";
import { ThreadRow } from "../web-master-preview/inbox-v2-thread-row";
import { InboxView } from "../web-master-preview/inbox-v2-threads";
import {
  INBOX_DESIGN_NOW,
  type InboxActivityItem,
  type InboxNotification,
  inboxProjects,
  NotificationReason,
  notificationReasonLabels,
} from "./inbox-v2-design-fixtures";
import {
  groupNotifications,
  InboxDesignView,
  InboxGrouping,
  InboxPriorityTreatment,
  isPriorityNotification,
} from "./inbox-v2-design-model";

export type NotificationRowHandlers = {
  isArchived: (id: string) => boolean;
  isBookmarked: (id: string) => boolean;
  onArchive: (id: string) => void;
  onBookmark: (id: string) => void;
  onRead: (id: string) => void;
  onReply: (id: string, body: string) => void;
  onResolve: (id: string) => void;
  onSelect: (id: string) => void;
};

export function NotificationList({
  grouping,
  handlers,
  notifications,
  priority,
  selectedId,
  view,
}: {
  grouping: InboxGrouping;
  handlers: NotificationRowHandlers;
  notifications: readonly InboxNotification[];
  priority: InboxPriorityTreatment;
  selectedId: string | null;
  view: InboxDesignView;
}) {
  const rowProps = { handlers, priority, selectedId, view };
  if (grouping === InboxGrouping.None) {
    return (
      <div>
        {notifications.map((notification) => (
          <NotificationRow
            key={notification.id}
            notification={notification}
            {...rowProps}
          />
        ))}
      </div>
    );
  }
  return (
    <div>
      {groupNotifications(notifications, grouping, inboxProjects).map(
        (group) => (
          <NotificationGroup
            artifactId={group.artifactId}
            artifactType={group.artifactType}
            key={group.key}
            title={group.title}
            unreadCount={group.unreadCount}
          >
            {group.notifications.map((notification) => (
              <NotificationRow
                key={notification.id}
                notification={notification}
                showArtifact={grouping !== InboxGrouping.Artifact}
                {...rowProps}
              />
            ))}
          </NotificationGroup>
        )
      )}
    </div>
  );
}

function NotificationRow({
  handlers,
  notification,
  priority,
  selectedId,
  showArtifact = true,
  view,
}: {
  handlers: NotificationRowHandlers;
  notification: InboxNotification;
  priority: InboxPriorityTreatment;
  selectedId: string | null;
  showArtifact?: boolean;
  view: InboxDesignView;
}) {
  const { id } = notification;
  const highlighted =
    priority === InboxPriorityTreatment.Highlight &&
    view === InboxDesignView.Inbox &&
    isPriorityNotification(notification);
  const bookmarked = handlers.isBookmarked(id);
  return (
    <ThreadRow
      archived={handlers.isArchived(id)}
      bookmarked={bookmarked}
      highlight={highlighted ? <PriorityMarker /> : undefined}
      onArchive={() => handlers.onArchive(id)}
      onBookmark={() => handlers.onBookmark(id)}
      onRead={() => handlers.onRead(id)}
      onReply={(body) => handlers.onReply(id, body)}
      onResolve={() => handlers.onResolve(id)}
      onSelect={() => handlers.onSelect(id)}
      reasons={
        <>
          <ReasonBadge reason={notification.reason} />
          {bookmarked ? <BookmarkedMark /> : null}
        </>
      }
      selected={selectedId === id}
      showArtifact={showArtifact}
      thread={notification.thread}
      view={
        view === InboxDesignView.Archive ? InboxView.Archive : InboxView.All
      }
    />
  );
}

export function PriorityMarker() {
  return (
    <span className="inline-flex items-center gap-1 font-medium text-warning-foreground text-xs">
      <ZapIcon aria-hidden="true" className="size-3.5 fill-current" />
      Priority
    </span>
  );
}

function BookmarkedMark() {
  return (
    <BookmarkIcon
      aria-label="Bookmarks"
      className="size-3.5 fill-current text-muted-foreground"
      role="img"
    />
  );
}

function ReasonBadge({ reason }: { reason: NotificationReason }) {
  if (reason === NotificationReason.AgentQuestion) {
    return (
      <Badge variant="ai">
        <BotIcon aria-hidden="true" />
        {notificationReasonLabels[reason]}
      </Badge>
    );
  }
  return (
    <Badge
      variant={reason === NotificationReason.Mention ? "info" : "secondary"}
    >
      {notificationReasonLabels[reason]}
    </Badge>
  );
}

function NotificationGroup({
  artifactId,
  artifactType,
  children,
  title,
  unreadCount,
}: {
  artifactId?: string;
  artifactType?: InboxNotification["thread"]["artifactType"];
  children: React.ReactNode[];
  title: string;
  unreadCount: number;
}) {
  const [open, setOpen] = useState(true);
  const Icon = artifactType ? artifactIcons[artifactType] : FolderIcon;
  return (
    <section className="border-b last:border-b-0">
      <button
        aria-expanded={open}
        className={cn(
          "sticky top-0 z-[1] flex w-full items-center gap-2 bg-background/95 px-3 py-2 text-left backdrop-blur focus-visible:ring-inset",
          CHIP_FOCUS_RING_CLASS
        )}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90"
          )}
        />
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm">
          {artifactId ? (
            <strong className="font-medium">{artifactId} </strong>
          ) : null}
          <span
            className={artifactId ? "text-muted-foreground" : "font-medium"}
          >
            {title}
          </span>
        </span>
        <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
          {children.length}
        </span>
        {unreadCount ? (
          <Badge className="tabular-nums" variant="default">
            {unreadCount}
          </Badge>
        ) : null}
      </button>
      {open ? <div className="pb-1">{children}</div> : null}
    </section>
  );
}

export function ActivityFeed({
  items,
}: {
  items: readonly InboxActivityItem[];
}) {
  return (
    <ol className="space-y-1 px-3 py-2">
      {items.map((item) => {
        const Icon = artifactIcons[item.artifactType];
        return (
          <li key={item.id}>
            <ActivityEntry
              actor={<strong className="text-foreground">{item.actor}</strong>}
              avatar={
                <Avatar className="size-6">
                  <AvatarFallback className="text-[10px]">
                    {avatarInitial(item.initials)}
                  </AvatarFallback>
                </Avatar>
              }
              createdAt={item.createdAt}
              now={INBOX_DESIGN_NOW}
            >
              {item.action}{" "}
              <span className="whitespace-nowrap">
                ·{" "}
                <Icon
                  aria-hidden="true"
                  className="inline size-3.5 align-[-2px]"
                />{" "}
                <span className="text-foreground">{item.artifactId}</span>{" "}
                {item.artifactTitle}
              </span>
            </ActivityEntry>
          </li>
        );
      })}
    </ol>
  );
}
