import type { ArtifactActivityFeedItem } from "@repo/api/src/types/artifact-activity-feed";
import type { FeedItem, FeedItemKind } from "../feed-item";

export const ACTIVITY_SOURCE_ID = "activity";

export const ActivityArtifactKind = {
  Document: "document",
  Session: "session",
  Branch: "branch",
} as const;
export type ActivityArtifactKind =
  (typeof ActivityArtifactKind)[keyof typeof ActivityArtifactKind];

export const ActivityDirectoryStatus = {
  Pending: "pending",
  Ready: "ready",
  Unavailable: "unavailable",
} as const;
export type ActivityDirectoryStatus =
  (typeof ActivityDirectoryStatus)[keyof typeof ActivityDirectoryStatus];

export type ActivityDirectory<TRecord> = {
  status: ActivityDirectoryStatus;
  find: (id: string) => TRecord | null;
};

export type ActivityFeedItem = FeedItem & {
  kind: typeof FeedItemKind.Activity;
  sourceId: typeof ACTIVITY_SOURCE_ID;
  event: ArtifactActivityFeedItem;
};
