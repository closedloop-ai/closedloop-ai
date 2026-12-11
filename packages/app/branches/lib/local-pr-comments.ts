import {
  BranchCommentsBudget,
  type BranchCommentsFailureReason,
  type BranchCommentsState,
  type BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";

export function buildLocalCommentsResponse({
  branchId,
  state,
  prNumber,
  prUrl,
  failureReason,
}: {
  branchId: string;
  state: BranchCommentsState;
  prNumber: number | null;
  prUrl: string | null;
  failureReason?: BranchCommentsFailureReason;
}): BranchPrCommentsResponse {
  const response: BranchPrCommentsResponse = {
    branchId,
    state,
    comments: [],
    budget: {
      maxComments: BranchCommentsBudget.MaxComments,
      pageSize: BranchCommentsBudget.PageSize,
      maxBodyBytes: BranchCommentsBudget.MaxBodyBytes,
      maxResponseBytes: BranchCommentsBudget.MaxResponseBytes,
      providerTruncated: false,
      responseTruncated: false,
      omittedComments: 0,
      bodyTruncatedCount: 0,
    },
    providerProofedAt: null,
    stale: false,
    mixedProjection: false,
    prNumber,
    prUrl,
  };
  if (failureReason) {
    response.failureReason = failureReason;
  }
  return response;
}
