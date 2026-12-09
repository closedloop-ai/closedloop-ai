import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedResult,
} from "@repo/api/src/types/artifact-activity-feed";
import { CommentSurface } from "@repo/api/src/types/comment";

export const BRANCH_ACTIVITY_THREAD_ID = "00000000-0000-7000-8000-0000000000aa";

export const BRANCH_ACTIVITY_THREAD_SURFACE = CommentSurface.BranchTimeline;

const BRANCH_ACTIVITY_ACTOR_ID = "11111111-1111-4111-8111-1111111111aa";

export function branchActivityPage(): ArtifactActivityFeedResult {
  return {
    items: [
      {
        action: null,
        actor: {
          id: BRANCH_ACTIVITY_ACTOR_ID,
          kind: ActivityFeedActorKind.Human,
        },
        after: null,
        before: null,
        createdAt: new Date("2026-10-02T12:00:00.000Z"),
        id: `comment:${BRANCH_ACTIVITY_THREAD_ID}`,
        payload: {
          surface: BRANCH_ACTIVITY_THREAD_SURFACE,
          threadId: BRANCH_ACTIVITY_THREAD_ID,
        },
        source: ActivityFeedItemSource.Comment,
      },
      {
        action: ArtifactActivityAction.FieldChange,
        actor: {
          id: BRANCH_ACTIVITY_ACTOR_ID,
          kind: ActivityFeedActorKind.Human,
        },
        after: { name: "feature/branches-detail" },
        before: { name: "feature/branches" },
        createdAt: new Date("2026-10-01T12:00:00.000Z"),
        id: "event:11111111-1111-4111-8111-111111111111",
        payload: null,
        source: ActivityFeedItemSource.Event,
      },
    ],
    nextCursor: null,
  };
}
