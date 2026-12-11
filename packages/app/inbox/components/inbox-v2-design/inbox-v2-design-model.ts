import {
  type ArtifactType,
  Reason,
} from "../web-master-preview/inbox-v2-threads";
import {
  type InboxNotification,
  type InboxProject,
  NotificationReason,
} from "./inbox-v2-design-fixtures";

export const InboxFeedLayout = {
  Tabs: "tabs",
  Separate: "separate",
} as const;
export type InboxFeedLayout =
  (typeof InboxFeedLayout)[keyof typeof InboxFeedLayout];

export const InboxGrouping = {
  None: "none",
  Artifact: "artifact",
  Project: "project",
} as const;
export type InboxGrouping = (typeof InboxGrouping)[keyof typeof InboxGrouping];

export const InboxPriorityTreatment = {
  Highlight: "highlight",
  Tab: "tab",
  None: "none",
} as const;
export type InboxPriorityTreatment =
  (typeof InboxPriorityTreatment)[keyof typeof InboxPriorityTreatment];

export const InboxDesignView = {
  Priority: "priority",
  Inbox: "inbox",
  Activity: "activity",
  Bookmarks: "bookmarks",
  Archive: "archive",
} as const;
export type InboxDesignView =
  (typeof InboxDesignView)[keyof typeof InboxDesignView];

export const InboxQuickFilter = {
  OwnedByMe: "owned",
  DirectMentions: "mentions",
} as const;
export type InboxQuickFilter =
  (typeof InboxQuickFilter)[keyof typeof InboxQuickFilter];

const PRIORITY_REASONS: readonly NotificationReason[] = [
  NotificationReason.Mention,
  NotificationReason.AgentQuestion,
  NotificationReason.ReviewRequest,
];

export function isPriorityNotification(
  notification: InboxNotification
): boolean {
  return (
    !notification.thread.resolved &&
    PRIORITY_REASONS.includes(notification.reason)
  );
}

export type InboxPersonalState = {
  archivedIds: readonly string[];
  bookmarkedIds: readonly string[];
};

export function selectViewNotifications(
  notifications: readonly InboxNotification[],
  view: InboxDesignView,
  { archivedIds, bookmarkedIds }: InboxPersonalState,
  quickFilters: readonly InboxQuickFilter[] = []
): InboxNotification[] {
  const archived = new Set(archivedIds);
  const bookmarked = new Set(bookmarkedIds);
  return notifications
    .filter((notification) => {
      switch (view) {
        case InboxDesignView.Archive:
          return archived.has(notification.id);
        case InboxDesignView.Bookmarks:
          return bookmarked.has(notification.id);
        case InboxDesignView.Inbox:
          return !archived.has(notification.id);
        case InboxDesignView.Priority:
          return (
            !archived.has(notification.id) &&
            isPriorityNotification(notification)
          );
        default:
          return false;
      }
    })
    .filter((notification) =>
      quickFilters.every((filter) => matchesQuickFilter(notification, filter))
    )
    .sort(compareNewestFirst);
}

export function countBadge(
  notifications: readonly InboxNotification[],
  archivedIds: readonly string[]
): number {
  const archived = new Set(archivedIds);
  return notifications.filter(
    (notification) =>
      !archived.has(notification.id) &&
      notification.thread.unread &&
      !notification.thread.resolved
  ).length;
}

export function countPriority(
  notifications: readonly InboxNotification[],
  archivedIds: readonly string[]
): number {
  const archived = new Set(archivedIds);
  return notifications.filter(
    (notification) =>
      !archived.has(notification.id) &&
      notification.thread.unread &&
      isPriorityNotification(notification)
  ).length;
}

export type InboxGroup = {
  key: string;
  title: string;
  artifactId?: string;
  artifactType?: ArtifactType;
  notifications: InboxNotification[];
  unreadCount: number;
};

export function groupNotifications(
  notifications: readonly InboxNotification[],
  grouping: InboxGrouping,
  projects: readonly InboxProject[]
): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const notification of [...notifications].sort(compareNewestFirst)) {
    const key = groupKey(notification, grouping);
    const group = groups.get(key) ?? newGroup(notification, grouping, projects);
    group.notifications.push(notification);
    if (notification.thread.unread) {
      group.unreadCount += 1;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

function groupKey(
  notification: InboxNotification,
  grouping: InboxGrouping
): string {
  if (grouping === InboxGrouping.Project) {
    return notification.projectId;
  }
  if (grouping === InboxGrouping.Artifact) {
    return notification.thread.artifactId;
  }
  return "all";
}

function newGroup(
  notification: InboxNotification,
  grouping: InboxGrouping,
  projects: readonly InboxProject[]
): InboxGroup {
  const key = groupKey(notification, grouping);
  if (grouping === InboxGrouping.Artifact) {
    return {
      key,
      title: notification.thread.artifactTitle,
      artifactId: notification.thread.artifactId,
      artifactType: notification.thread.artifactType,
      notifications: [],
      unreadCount: 0,
    };
  }
  const project = projects.find(
    (candidate) => candidate.id === notification.projectId
  );
  return {
    key,
    title: project?.name ?? notification.projectId,
    notifications: [],
    unreadCount: 0,
  };
}

function matchesQuickFilter(
  notification: InboxNotification,
  filter: InboxQuickFilter
): boolean {
  if (filter === InboxQuickFilter.DirectMentions) {
    return notification.reason === NotificationReason.Mention;
  }
  return isOwnedByMe(notification);
}

function isOwnedByMe(notification: InboxNotification): boolean {
  return (
    notification.reason === NotificationReason.OwnedArtifactComment ||
    notification.thread.reasons.includes(Reason.Owner)
  );
}

function compareNewestFirst(a: InboxNotification, b: InboxNotification) {
  return b.thread.sort - a.thread.sort || a.id.localeCompare(b.id);
}
