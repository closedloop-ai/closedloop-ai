import type { JsonValue } from "./common.js";

export const ActivityFeedActorKind = {
  Human: "human",
  Agent: "agent",
  System: "system",
} as const;
export type ActivityFeedActorKind =
  (typeof ActivityFeedActorKind)[keyof typeof ActivityFeedActorKind];

export type ActivityFeedActor = {
  kind: ActivityFeedActorKind;
  id: string | null;
  externalName?: string;
};

export const ActivityFeedItemSource = {
  Event: "event",
  VersionCreated: "version_created",
  Derivation: "derivation",
  Comment: "comment",
} as const;
export type ActivityFeedItemSource =
  (typeof ActivityFeedItemSource)[keyof typeof ActivityFeedItemSource];

export type ArtifactActivityFeedItem = {
  id: string;
  source: ActivityFeedItemSource;
  action: string | null;
  actor: ActivityFeedActor;
  before: JsonValue | null;
  after: JsonValue | null;
  payload: JsonValue | null;
  createdAt: Date;
};

export const ARTIFACT_ACTIVITY_FEED_MAX_LIMIT = 100;

export const ARTIFACT_ACTIVITY_FEED_DEFAULT_LIMIT = 50;

export type ArtifactActivityFeedResult = {
  items: ArtifactActivityFeedItem[];
  nextCursor: string | null;
};
