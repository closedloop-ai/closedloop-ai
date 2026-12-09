import { CommentSyncStatus } from "@repo/api/src/types/comment-thread-dto";

export function hasUnconfirmedGitHubSync(comment: {
  syncStates: readonly { state: string }[];
}): boolean {
  return comment.syncStates.some(
    (syncState) => syncState.state !== CommentSyncStatus.Synced
  );
}
