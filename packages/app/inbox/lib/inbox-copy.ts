import {
  NotificationCategory,
  NotificationType,
} from "@repo/api/src/types/notification";

export type InboxCopy = {
  tabs: { all: string; inbox: string; myArtifacts: string };
  filters: {
    unread: string;
    category: string;
    type: string;
    from: string;
    project: string;
    artifactType: string;
    bookmarked: string;
    archived: string;
    status: string;
    directMentions: string;
    clearAll: string;
  };
  actions: {
    archive: string;
    markUnread: string;
    markAllAsRead: string;
    delete: string;
    deletedToast: string;
    bookmark: string;
    reply: string;
    resolve: string;
    reopen: string;
    resolvedNote: string;
    resolvedTag: string;
    replyPlaceholder: string;
    editComment: string;
    saveEdit: string;
    cancelEdit: string;
  };
  columns: {
    title: string;
    type: string;
    project: string;
    status: string;
    updated: string;
  };
  states: {
    loadingTitle: string;
    emptyTitle: string;
    emptyDescription: string;
    emptyBookmarked: string;
    emptyMentions: string;
    emptyArchived: string;
    unavailableTitle: string;
    unavailableDescription: string;
    noLongerAccessible: string | undefined;
    emptyMyArtifacts: string | undefined;
    emptyFilterResult: string;
    emptyFilterDescription: string;
    clearFilters: string;
  };
  subscriptions: {
    optOut: string;
    optBackIn: string;
    mentionsOnly: string;
    unsubscribeThread: string;
    subscribed: string;
  };
  replies: { one: string; other: string };
  reasons: Record<NotificationType, string>;
  ownership: {
    reassigned: (from: string, to: string) => string;
    assignedToYou: string;
  };
  preferences: {
    title: string | undefined;
    lockedExplanation: string | undefined;
    categories: Record<NotificationCategory, string | undefined>;
  };
};

export const INBOX_COPY: InboxCopy = {
  tabs: { all: "All", inbox: "Inbox", myArtifacts: "My Artifacts" },
  filters: {
    unread: "Unread",
    category: "Category",
    type: "Type",
    from: "From",
    project: "Project",
    artifactType: "Artifact type",
    bookmarked: "Bookmarked",
    archived: "Archived",
    status: "Status",
    directMentions: "@Mentioned",
    clearAll: "Clear all",
  },
  actions: {
    archive: "Archive",
    markUnread: "Mark unread",
    markAllAsRead: "Mark all as read",
    delete: "Delete",
    deletedToast: "Moved to trash",
    bookmark: "Bookmark",
    reply: "Reply",
    resolve: "Resolve",
    reopen: "Reopen",
    resolvedNote: "Resolved · no longer blocks inbox zero.",
    resolvedTag: "Resolved",
    replyPlaceholder: "Reply or add others with @",
    editComment: "Edit comment",
    saveEdit: "Save",
    cancelEdit: "Cancel",
  },
  columns: {
    title: "Title",
    type: "Type",
    project: "Project",
    status: "Status",
    updated: "Updated",
  },
  states: {
    loadingTitle: "Loading notifications...",
    emptyTitle: "Inbox zero",
    emptyDescription:
      "You have resolved every comment thread that needs your attention.",
    // ISS-14667 expected empty Bookmarked copy (Kaito Castellane, 2026-11-23).
    emptyBookmarked: "No bookmarked notifications",
    // ISS-14667: operator-approved scoped labels, 2026-11-24.
    emptyMentions: "No mentions",
    emptyArchived: "No archived notifications",
    unavailableTitle: "Notifications unavailable",
    unavailableDescription:
      "Notifications are currently unavailable. Please try again later.",
    noLongerAccessible: undefined,
    emptyMyArtifacts: undefined,
    emptyFilterResult: "No items match your filters",
    emptyFilterDescription: "Try adjusting your filters or search term.",
    clearFilters: "Clear filters",
  },
  subscriptions: {
    optOut: "Opt out",
    optBackIn: "Opt back in",
    mentionsOnly: "Mentions only",
    unsubscribeThread: "Unsubscribe",
    subscribed: "Subscribed",
  },
  replies: { one: "reply", other: "replies" },
  ownership: {
    reassigned: (from, to) => `Reassigned from ${from} to ${to}`,
    assignedToYou: "Assigned to you",
  },
  reasons: {
    [NotificationType.Mention]: "Mention",
    [NotificationType.ThreadReply]: "Thread reply",
    [NotificationType.SubscribedArtifactComment]: "Subscribed artifact comment",
    [NotificationType.ReviewRequest]: "Review request",
    [NotificationType.OwnershipChange]: "Ownership change",
    [NotificationType.CollaboratorAdded]: "Collaborator added",
    [NotificationType.ArtifactStatusChange]: "Status change",
    [NotificationType.PullRequestLinkChange]: "PR link change",
    [NotificationType.IntegrationSyncFailure]: "Sync failure",
  },
  preferences: {
    title: undefined,
    lockedExplanation: undefined,
    categories: {
      [NotificationCategory.Direct]: undefined,
      [NotificationCategory.Conversation]: undefined,
    },
  },
};
