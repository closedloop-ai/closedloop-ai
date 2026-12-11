import {
  BranchCommentsBudget,
  BranchCommentsState,
  type BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";

export function emptySyncedBranchComments(input: {
  branchId: string;
  prNumber: number | null;
  prUrl: string | null;
  providerProofedAt: string | null;
}): BranchPrCommentsResponse {
  return {
    branchId: input.branchId,
    budget: {
      bodyTruncatedCount: 0,
      maxBodyBytes: BranchCommentsBudget.MaxBodyBytes,
      maxComments: BranchCommentsBudget.MaxComments,
      maxResponseBytes: BranchCommentsBudget.MaxResponseBytes,
      omittedComments: 0,
      pageSize: BranchCommentsBudget.PageSize,
      providerTruncated: false,
      responseTruncated: false,
    },
    comments: [],
    mixedProjection: false,
    prNumber: input.prNumber,
    prUrl: input.prUrl,
    providerProofedAt: input.providerProofedAt,
    stale: false,
    state: BranchCommentsState.SyncedEmpty,
  };
}
