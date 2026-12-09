import type { CommentDto } from "@repo/api/src/types/comment-thread-dto";

export type NewCommentBaseline = {
  active: boolean;
  readThroughAt: string | null;
  createdAt: string;
};

export function newCommentIds(
  comments: readonly Pick<CommentDto, "id" | "createdAt" | "author">[],
  baseline: NewCommentBaseline,
  viewerId: string | null
): ReadonlySet<string> {
  const since = Date.parse(baseline.readThroughAt ?? baseline.createdAt);
  if (!baseline.active || viewerId === null || Number.isNaN(since)) {
    return new Set();
  }
  const readOnce = baseline.readThroughAt !== null;
  return new Set(
    comments
      .filter((comment) => {
        const at = Date.parse(comment.createdAt);
        return (
          comment.author.id !== viewerId &&
          (readOnce ? at > since : at >= since)
        );
      })
      .map((comment) => comment.id)
  );
}
