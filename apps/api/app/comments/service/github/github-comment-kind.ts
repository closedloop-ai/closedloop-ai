import { BranchPrCommentKind } from "@repo/api/src/types/branch";
import { GitHubCommentThreadKind } from "@repo/database";

/** A projected GitHub comment's kind, from its thread's kind and its reply link. */
export function githubCommentKind(
  threadKind: GitHubCommentThreadKind | null | undefined,
  inReplyToId: string | null
): BranchPrCommentKind {
  if (threadKind === GitHubCommentThreadKind.ISSUE_COMMENT) {
    return BranchPrCommentKind.Issue;
  }
  if (inReplyToId) {
    return BranchPrCommentKind.ReviewReply;
  }
  return BranchPrCommentKind.Review;
}
