import {
  InboxArtifactType,
  NotificationCategory,
  NotificationType,
} from "./inbox-notifications-fixtures";

export const notificationTypeLabels: Record<NotificationType, string> = {
  [NotificationType.Mention]: "Mention",
  [NotificationType.ThreadReply]: "Thread reply",
  [NotificationType.SubscribedArtifactComment]: "Subscribed artifact comment",
  [NotificationType.ReviewRequest]: "Review request",
  [NotificationType.OwnershipChange]: "Ownership change",
  [NotificationType.CollaboratorAdded]: "Collaborator added",
};

export const notificationCategoryLabels: Record<NotificationCategory, string> =
  {
    [NotificationCategory.Direct]: "Direct",
    [NotificationCategory.Conversation]: "Conversation",
  };

export const inboxArtifactTypeLabels: Record<InboxArtifactType, string> = {
  [InboxArtifactType.Document]: "Document",
  [InboxArtifactType.Branch]: "Branch",
  [InboxArtifactType.Deployment]: "Deployment",
  [InboxArtifactType.Session]: "Session",
};

export const inboxLabels = {
  inboxTab: "Inbox",
  myArtifactsTab: "My Artifacts",
  unread: "Unread",
  category: "Category",
  type: "Type",
  from: "From",
  project: "Project",
  artifactType: "Artifact type",
  bookmarked: "Bookmarked",
  archived: "Archived",
  ownedByMe: "Owned by me",
  directMentions: "Direct mentions",
  mentioned: "@Mentioned",
  status: "Status",
  title: "Title",
  updated: "Updated",
  github: "GitHub",
  all: "All",
  noSelectionTitle: "No notification selected",
  noSelectionDescription: "Select a notification to see its thread here.",
  showEarlierComments: (count: number) =>
    `Show ${count} earlier ${count === 1 ? "comment" : "comments"}`,
  resolved: "Resolved",
} as const;

export const subscriptionLabels = {
  subscribed: "Subscribed",
  mentionsOnly: "Mentions only",
  optOut: "Opt out",
  optBackIn: "Opt back in",
  unsubscribe: "Unsubscribe",
} as const;
