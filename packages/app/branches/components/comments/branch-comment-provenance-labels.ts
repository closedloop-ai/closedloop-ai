import {
  BranchPrCommentKind,
  type BranchPrCommentKind as BranchPrCommentKindType,
} from "@repo/api/src/types/branch";

/** The provider a synchronized comment's source link opens. */
export const BRANCH_COMMENT_PROVIDER_NAME = "GitHub";

export const PROVIDER_COMMENT_RESOLVED_LABEL = "Resolved";
export const PROVIDER_COMMENT_UNRESOLVED_LABEL = "Unresolved";
export const PROVIDER_COMMENT_STALE_LABEL = "Stale";

export function providerKindLabel(
  kind: BranchPrCommentKindType | undefined
): string {
  return (kind && providerKindLabels[kind]) ?? "Provider comment";
}

/** The accessible name of one provider comment's own source link. */
export function providerCommentLinkLabel(
  kind: BranchPrCommentKindType | undefined,
  login: string
): string {
  return `View ${providerKindLabel(kind).toLocaleLowerCase()} by @${login} on ${BRANCH_COMMENT_PROVIDER_NAME}`;
}

const providerKindLabels = {
  [BranchPrCommentKind.Issue]: "Issue comment",
  [BranchPrCommentKind.Review]: "Review comment",
  [BranchPrCommentKind.ReviewReply]: "Review reply",
} satisfies Record<BranchPrCommentKindType, string>;
