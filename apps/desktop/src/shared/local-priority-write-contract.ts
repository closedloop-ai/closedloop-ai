import type { UpdateArtifactPriorityRequest } from "@repo/api/src/types/artifact-priority-mutation";
import type { Priority } from "@repo/api/src/types/common";

export const LOCAL_SESSION_PRIORITY_WRITE_CHANNEL =
  "desktop:db:set-session-priority" as const;

export const LOCAL_BRANCH_PRIORITY_WRITE_CHANNEL =
  "desktop:db:set-branch-priority" as const;

export type LocalPriorityWriteRequest = UpdateArtifactPriorityRequest & {
  id: string;
};

export const LocalPriorityWriteStatus = {
  Written: "written",
  Stale: "stale",
  NotFound: "not_found",
} as const;
export type LocalPriorityWriteStatus =
  (typeof LocalPriorityWriteStatus)[keyof typeof LocalPriorityWriteStatus];

export type LocalPriorityWriteResult =
  | {
      status: typeof LocalPriorityWriteStatus.Written;
      priority: Priority | null;
    }
  | { status: typeof LocalPriorityWriteStatus.Stale }
  | { status: typeof LocalPriorityWriteStatus.NotFound };
