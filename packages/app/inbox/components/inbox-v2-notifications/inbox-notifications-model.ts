import {
  type InboxArtifactType,
  type InboxNotification,
  NotificationCategory,
  NotificationType,
  type OwnedArtifact,
} from "./inbox-notifications-fixtures";

export const notificationCategoryByType: Record<
  NotificationType,
  NotificationCategory
> = {
  [NotificationType.Mention]: NotificationCategory.Direct,
  [NotificationType.ThreadReply]: NotificationCategory.Conversation,
  [NotificationType.SubscribedArtifactComment]:
    NotificationCategory.Conversation,
  [NotificationType.ReviewRequest]: NotificationCategory.Direct,
  [NotificationType.OwnershipChange]: NotificationCategory.Direct,
  [NotificationType.CollaboratorAdded]: NotificationCategory.Direct,
};

export const InboxPreset = {
  OwnedByMe: "owned_by_me",
  DirectMentions: "direct_mentions",
} as const;
export type InboxPreset = (typeof InboxPreset)[keyof typeof InboxPreset];

export type InboxFilters = {
  unread: boolean;
  bookmarked: boolean;
  archived: boolean;
  presets: InboxPreset[];
  categories: NotificationCategory[];
  types: NotificationType[];
  fromIds: string[];
  projectIds: string[];
  artifactTypes: InboxArtifactType[];
};

export const EMPTY_INBOX_FILTERS: InboxFilters = {
  unread: false,
  bookmarked: false,
  archived: false,
  presets: [],
  categories: [],
  types: [],
  fromIds: [],
  projectIds: [],
  artifactTypes: [],
};

export type InboxPersonalState = {
  archivedIds: readonly string[];
  bookmarkedIds: readonly string[];
};

export type InboxFilterContext = InboxPersonalState & {
  ownedArtifactIds: readonly string[];
  personIdByName: (name: string) => string;
};

export function selectInboxNotifications(
  notifications: readonly InboxNotification[],
  filters: InboxFilters,
  context: InboxFilterContext
): InboxNotification[] {
  return notifications
    .filter((notification) => matchesFilters(notification, filters, context))
    .sort(compareLatestActivityFirst);
}

export function countInboxBadge(
  notifications: readonly InboxNotification[],
  archivedIds: readonly string[]
): number {
  return notifications.filter(
    (notification) =>
      notification.thread.unread &&
      !notification.thread.resolved &&
      !archivedIds.includes(notification.id)
  ).length;
}

export function matchesFrom(
  notification: InboxNotification,
  fromIds: readonly string[],
  personIdByName: (name: string) => string
): boolean {
  if (!notification.commentDriven) {
    return fromIds.includes(notification.actorId);
  }
  const authors = [
    notification.thread.author,
    ...notification.thread.replies.map((reply) => reply.author),
  ];
  return authors.some((author) => fromIds.includes(personIdByName(author)));
}

export function isFilterActive(filters: InboxFilters): boolean {
  return (
    filters.unread ||
    filters.bookmarked ||
    filters.archived ||
    filters.presets.length > 0 ||
    filters.categories.length > 0 ||
    filters.types.length > 0 ||
    filters.fromIds.length > 0 ||
    filters.projectIds.length > 0 ||
    filters.artifactTypes.length > 0
  );
}

export type MyArtifactsFilters = {
  projectIds: string[];
  artifactTypes: InboxArtifactType[];
  statuses: string[];
};

export const EMPTY_MY_ARTIFACTS_FILTERS: MyArtifactsFilters = {
  projectIds: [],
  artifactTypes: [],
  statuses: [],
};

export function selectMyArtifacts(
  artifacts: readonly OwnedArtifact[],
  filters: MyArtifactsFilters
): OwnedArtifact[] {
  return artifacts
    .filter(
      (artifact) =>
        matchesAny(filters.projectIds, artifact.projectId) &&
        matchesAny(filters.artifactTypes, artifact.type) &&
        matchesAny(filters.statuses, artifact.status)
    )
    .sort(
      (a, b) =>
        b.updatedAt.getTime() - a.updatedAt.getTime() ||
        a.id.localeCompare(b.id)
    );
}

export function myArtifactStatusOptions(
  artifacts: readonly OwnedArtifact[]
): { id: string; label: string }[] {
  const options = new Map<string, string>();
  for (const artifact of artifacts) {
    options.set(artifact.status, artifact.statusLabel);
  }
  return [...options].map(([id, label]) => ({ id, label }));
}

export function isMyArtifactsFilterActive(filters: MyArtifactsFilters) {
  return (
    filters.projectIds.length > 0 ||
    filters.artifactTypes.length > 0 ||
    filters.statuses.length > 0
  );
}

function matchesFilters(
  notification: InboxNotification,
  filters: InboxFilters,
  context: InboxFilterContext
): boolean {
  const archived = context.archivedIds.includes(notification.id);
  if (archived !== filters.archived) {
    return false;
  }
  if (filters.unread && !notification.thread.unread) {
    return false;
  }
  if (filters.bookmarked && !context.bookmarkedIds.includes(notification.id)) {
    return false;
  }
  return (
    filters.presets.every((preset) =>
      matchesPreset(notification, preset, context)
    ) &&
    matchesAny(
      filters.categories,
      notificationCategoryByType[notification.type]
    ) &&
    matchesAny(filters.types, notification.type) &&
    matchesAny(filters.projectIds, notification.projectId) &&
    matchesAny(filters.artifactTypes, notification.artifactType) &&
    (filters.fromIds.length === 0 ||
      matchesFrom(notification, filters.fromIds, context.personIdByName))
  );
}

function matchesPreset(
  notification: InboxNotification,
  preset: InboxPreset,
  context: InboxFilterContext
): boolean {
  if (preset === InboxPreset.OwnedByMe) {
    return context.ownedArtifactIds.includes(notification.thread.artifactId);
  }
  return notification.type === NotificationType.Mention;
}

function matchesAny<T>(selected: readonly T[], value: T | null): boolean {
  return selected.length === 0 || (value !== null && selected.includes(value));
}

function compareLatestActivityFirst(
  a: InboxNotification,
  b: InboxNotification
): number {
  return b.thread.sort - a.thread.sort || a.id.localeCompare(b.id);
}

export const InboxScope = {
  Inbox: "inbox",
  Bookmarked: "bookmarked",
  Archived: "archived",
} as const;
export type InboxScope = (typeof InboxScope)[keyof typeof InboxScope];

export function withInboxScope(
  filters: InboxFilters,
  scope: InboxScope
): InboxFilters {
  return {
    ...filters,
    unread: false,
    bookmarked: scope === InboxScope.Bookmarked,
    archived: scope === InboxScope.Archived,
  };
}

export function isFacetFilterActive(filters: InboxFilters): boolean {
  return isFilterActive({
    ...filters,
    unread: false,
    bookmarked: false,
    archived: false,
    presets: [],
  });
}
