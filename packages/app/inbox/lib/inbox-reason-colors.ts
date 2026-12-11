import { NotificationType } from "@repo/api/src/types/notification";
import type { TagColor } from "@repo/api/src/types/tag";

export const REPLIES_TAG_TONE = "replies" as const;
export type InboxReasonTone = TagColor | typeof REPLIES_TAG_TONE;

export const INBOX_REASON_TONES: Record<NotificationType, InboxReasonTone> = {
  [NotificationType.ThreadReply]: REPLIES_TAG_TONE,
  [NotificationType.OwnershipChange]: "green",
  [NotificationType.SubscribedArtifactComment]: REPLIES_TAG_TONE,
  [NotificationType.Mention]: "cyan",
  [NotificationType.CollaboratorAdded]: "orange",
  [NotificationType.ReviewRequest]: "red",
  [NotificationType.ArtifactStatusChange]: "green",
  [NotificationType.PullRequestLinkChange]: "cyan",
  [NotificationType.IntegrationSyncFailure]: "red",
};
