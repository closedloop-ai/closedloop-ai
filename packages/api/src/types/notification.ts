export const NotificationType = {
  Mention: "mention",
  ThreadReply: "thread_reply",
  SubscribedArtifactComment: "subscribed_artifact_comment",
  ReviewRequest: "review_request",
  OwnershipChange: "ownership_change",
  CollaboratorAdded: "collaborator_added",
  ArtifactStatusChange: "status_change",
  PullRequestLinkChange: "pull_request_link_change",
  IntegrationSyncFailure: "integration_sync_failure",
} as const;
export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];

export const NotificationCategory = {
  Direct: "direct",
  Conversation: "conversation",
} as const;
export type NotificationCategory =
  (typeof NotificationCategory)[keyof typeof NotificationCategory];

export const NotificationSource = {
  Native: "native",
  External: "external",
} as const;
export type NotificationSource =
  (typeof NotificationSource)[keyof typeof NotificationSource];

export const NotificationActorKind = {
  User: "user",
  Agent: "agent",
  External: "external",
} as const;
export type NotificationActorKind =
  (typeof NotificationActorKind)[keyof typeof NotificationActorKind];

export const ArtifactSubscriptionLevel = {
  MentionsOnly: "mentions_only",
  Subscribed: "subscribed",
} as const;
export type ArtifactSubscriptionLevel =
  (typeof ArtifactSubscriptionLevel)[keyof typeof ArtifactSubscriptionLevel];

export const ArtifactSubscriptionOrigin = {
  Manual: "manual",
  Owner: "owner",
  Commenter: "commenter",
} as const;
export type ArtifactSubscriptionOrigin =
  (typeof ArtifactSubscriptionOrigin)[keyof typeof ArtifactSubscriptionOrigin];

export const NotificationPreferenceScope = {
  User: "user",
  Project: "project",
} as const;
export type NotificationPreferenceScope =
  (typeof NotificationPreferenceScope)[keyof typeof NotificationPreferenceScope];

export const NotificationDeviceKind = {
  WebPush: "web_push",
  Desktop: "desktop",
} as const;
export type NotificationDeviceKind =
  (typeof NotificationDeviceKind)[keyof typeof NotificationDeviceKind];

export const NotificationChannel = {
  WebPush: "web_push",
  Desktop: "desktop",
  Email: "email",
} as const;
export type NotificationChannel =
  (typeof NotificationChannel)[keyof typeof NotificationChannel];

export const NotificationDeliveryStatus = {
  Pending: "pending",
  Sent: "sent",
  Dead: "dead",
  Skipped: "skipped",
} as const;
export type NotificationDeliveryStatus =
  (typeof NotificationDeliveryStatus)[keyof typeof NotificationDeliveryStatus];

export const NOTIFICATION_POLICY = {
  [NotificationType.Mention]: {
    category: NotificationCategory.Direct,
    canDisable: false,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.ReviewRequest]: {
    category: NotificationCategory.Direct,
    canDisable: false,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.OwnershipChange]: {
    category: NotificationCategory.Direct,
    canDisable: false,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.CollaboratorAdded]: {
    category: NotificationCategory.Direct,
    canDisable: false,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.ThreadReply]: {
    category: NotificationCategory.Conversation,
    canDisable: true,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.SubscribedArtifactComment]: {
    category: NotificationCategory.Conversation,
    canDisable: true,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.ArtifactStatusChange]: {
    category: NotificationCategory.Conversation,
    canDisable: true,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.PullRequestLinkChange]: {
    category: NotificationCategory.Conversation,
    canDisable: true,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
  [NotificationType.IntegrationSyncFailure]: {
    category: NotificationCategory.Direct,
    canDisable: false,
    defaultEnabled: true,
    inInbox: true,
    countsTowardBadge: true,
  },
} as const;

export const LEGACY_NOTIFICATION_TYPES: readonly NotificationType[] = [
  NotificationType.Mention,
  NotificationType.ThreadReply,
  NotificationType.SubscribedArtifactComment,
  NotificationType.ReviewRequest,
  NotificationType.OwnershipChange,
  NotificationType.CollaboratorAdded,
];
