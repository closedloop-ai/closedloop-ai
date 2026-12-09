import type {
  GitHubPullRequestIssueComment,
  GitHubPullRequestReview,
  GitHubPullRequestReviewComment,
  StatusCheckRollupResult,
} from "@repo/github";

export type GitHubBackfillProjectionDiff = {
  branchProjectionChangeCount: number;
  pullRequestProjectionChangeCount: number;
  lifecycleAtomProjectionChangeCount: number;
  branchLastActivityProjectionChangeCount: number;
  reviewDecisionProjectionChangeCount: number;
  checkProjectionChangeCount: number;
  issueCommentProjectionChangeCount: number;
  reviewCommentProjectionChangeCount: number;
  reviewThreadProjectionChangeCount: number;
  reviewProjectionChangeCount: number;
  statusCheckProjectionChangeCount: number;
  skippedBranchCount: number;
};

export type GitHubBackfillPullRequestMetadata = {
  number: number;
  issueComments: readonly GitHubPullRequestIssueComment[];
  issueCommentsComplete: boolean;
  reviewComments: readonly GitHubPullRequestReviewComment[];
  reviewCommentsComplete: boolean;
  reviews: readonly GitHubPullRequestReview[];
  statusCheckRollup: StatusCheckRollupResult | null;
};

export type GitHubBackfillProjectionScope = {
  organizationId: string;
  repositoryId: string | null;
  branchArtifactId: string;
  pullRequestDetailId: string;
  pullNumber: number;
  headSha: string | null;
};
