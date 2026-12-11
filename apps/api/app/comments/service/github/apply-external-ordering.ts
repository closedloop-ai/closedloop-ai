import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";

export type StoredGitHubComment = {
  commentId: string;
  threadId: string;
  key: Date | null;
  writtenAt: Date | null;
  body: string | null;
  deleted: boolean;
  deletedAt: Date | null;
  revision: number;
};

export const CommentWriteVerdict = {
  Apply: "apply",
  Same: "same",
  RejectOlder: "reject_older",
  RejectDeleted: "reject_deleted",
  RejectFuture: "reject_future",
} as const;
export type CommentWriteVerdict =
  (typeof CommentWriteVerdict)[keyof typeof CommentWriteVerdict];

export function decideCommentWrite(input: {
  stored: StoredGitHubComment | null;
  incomingKey: Date;
  incomingBody: string;
  reviveDeletedBefore: Date | null;
  listedAt: Date | null;
  firstVersion?: boolean;
  now: Date;
}): CommentWriteVerdict {
  if (!isWithinTrustedFutureBoundary(input.incomingKey, input.now)) {
    return CommentWriteVerdict.RejectFuture;
  }
  const { stored } = input;
  if (!stored) {
    return CommentWriteVerdict.Apply;
  }
  if (stored.deleted) {
    return isDeletedBefore(stored, input.reviveDeletedBefore)
      ? CommentWriteVerdict.Apply
      : CommentWriteVerdict.RejectDeleted;
  }
  if (!stored.key) {
    return CommentWriteVerdict.Apply;
  }
  const incoming = input.incomingKey.getTime();
  const current = stored.key.getTime();
  if (incoming < current) {
    return CommentWriteVerdict.RejectOlder;
  }
  if (incoming === current && stored.body === input.incomingBody) {
    return CommentWriteVerdict.Same;
  }
  if (
    incoming === current &&
    (input.firstVersion === true || isWrittenSince(stored, input.listedAt))
  ) {
    return CommentWriteVerdict.RejectOlder;
  }
  return CommentWriteVerdict.Apply;
}

export function isAcceptedVerdict(verdict: CommentWriteVerdict): boolean {
  return (
    verdict === CommentWriteVerdict.Apply ||
    verdict === CommentWriteVerdict.Same
  );
}

function isDeletedBefore(
  stored: StoredGitHubComment,
  listedAt: Date | null
): boolean {
  return Boolean(
    listedAt &&
      stored.deletedAt &&
      stored.deletedAt.getTime() < listedAt.getTime()
  );
}

export function strongestRejection(
  verdicts: readonly CommentWriteVerdict[]
): CommentWriteVerdict {
  for (const verdict of [
    CommentWriteVerdict.RejectFuture,
    CommentWriteVerdict.RejectDeleted,
  ]) {
    if (verdicts.includes(verdict)) {
      return verdict;
    }
  }
  return CommentWriteVerdict.RejectOlder;
}

function isWrittenSince(
  stored: StoredGitHubComment,
  listedAt: Date | null
): boolean {
  return Boolean(
    listedAt &&
      stored.writtenAt &&
      stored.writtenAt.getTime() >= listedAt.getTime()
  );
}
