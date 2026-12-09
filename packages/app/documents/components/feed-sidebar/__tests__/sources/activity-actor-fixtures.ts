import {
  type ActivityFeedActor,
  ActivityFeedActorKind,
} from "@repo/api/src/types/artifact-activity-feed";
import type { User } from "@repo/api/src/types/user";
import {
  type ActivityDirectory,
  ActivityDirectoryStatus,
} from "../../sources/activity-types";

export const DANA_NAME = "Dana Reed";

export const DANA_AVATAR_URL =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3C/svg%3E";

export const DANA: User = {
  id: "user_b",
  firstName: "Dana",
  lastName: "Reed",
  email: "dana@example.com",
} as User;

export const DANA_WITH_PHOTO: User = {
  ...DANA,
  avatarUrl: DANA_AVATAR_URL,
} as User;

export const AGENT_ACTOR: ActivityFeedActor = {
  kind: ActivityFeedActorKind.Agent,
  id: "agent-1",
};

export const SYSTEM_ACTOR: ActivityFeedActor = {
  kind: ActivityFeedActorKind.System,
  id: null,
};

export const HUMAN_ACTOR: ActivityFeedActor = {
  kind: ActivityFeedActorKind.Human,
  id: DANA.id,
};

export const RESOLVED_AGENT_ACTOR: ActivityFeedActor = {
  kind: ActivityFeedActorKind.Agent,
  id: DANA.id,
};

export function readyDirectory(record: User): ActivityDirectory<User> {
  return {
    status: ActivityDirectoryStatus.Ready,
    find: (id) => (id === record.id ? record : null),
  };
}

export const EXTERNAL_HUMAN_NAME = "Riley Provider";

export const EXTERNAL_HUMAN_ACTOR: ActivityFeedActor = {
  kind: ActivityFeedActorKind.Human,
  id: "external-human",
  externalName: EXTERNAL_HUMAN_NAME,
};
