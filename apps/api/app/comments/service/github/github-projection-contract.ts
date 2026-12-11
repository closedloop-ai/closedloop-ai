import type {
  GitHubCommentThreadKind,
  GitHubDiffSide,
  GitHubLegacyCommentState,
  ThreadStatus,
  TransactionClient,
} from "@repo/database";
import type { GitHubFetchProvenance } from "@/lib/github-fetch-provenance";

export type GitHubProjectionDb = Pick<
  TransactionClient,
  | "comment"
  | "commentThread"
  | "gitHubCommentProjection"
  | "gitHubCommentThreadProjection"
>;

export type GitHubProjectionAuthorInput = {
  userId: string;
  externalAuthorId?: string | null;
};

export type GitHubProjectionCommentInput = {
  githubCommentId: string | number;
  githubInReplyToCommentId?: string | number | null;
  githubHtmlUrl?: string | null;
  githubUpdatedAt?: Date | null;
  bodyMarkdown: string;
  author: GitHubProjectionAuthorInput;
  createdAt: Date;
};

export type BaseGitHubThreadProjectionInput = {
  organizationId: string;
  branchArtifactId: string;
  pullRequestDetailId: string;
  htmlUrl?: string | null;
  legacyState?: GitHubLegacyCommentState | null;
  resolutionStatus?: ThreadStatus | null;
  resolutionReadAt?: Date;
  resolvable?: boolean;
  lastSyncedAt?: Date | null;
  fetchProvenance?: GitHubFetchProvenance;
  revive?: boolean;
};

export type GitHubReviewThreadPosition = {
  path?: string | null;
  line?: number | null;
  originalLine?: number | null;
  side?: GitHubDiffSide | null;
  startLine?: number | null;
  startSide?: GitHubDiffSide | null;
  commitSha?: string | null;
};

export type UpsertGitHubIssueCommentThreadInput =
  BaseGitHubThreadProjectionInput & {
    comment: GitHubProjectionCommentInput;
  };

export type UpsertGitHubReviewCommentThreadInput =
  BaseGitHubThreadProjectionInput &
    GitHubReviewThreadPosition & {
      reviewThreadId?: string | null;
      reviewId?: string | null;
      rootCommentId: string | number;
      comments: GitHubProjectionCommentInput[];
      threadFieldsFromReply?: boolean;
    };

export type UpsertGitHubReviewSummaryThreadInput =
  BaseGitHubThreadProjectionInput & {
    reviewId: string | number;
    comment: GitHubProjectionCommentInput;
  };

export type UpsertGitHubThreadInput = Omit<
  UpsertGitHubReviewCommentThreadInput,
  "rootCommentId"
> & { threadKind: GitHubCommentThreadKind; rootCommentId: string };

export type SoftDeleteGitHubCommentProjectionInput = {
  organizationId: string;
  branchArtifactId: string;
  pullRequestDetailId: string;
  threadKind: GitHubCommentThreadKind;
  liveGithubCommentIds: ReadonlySet<string | number>;
  listedAt: Date;
  maxComments: number;
  deletedAt: Date;
  fetchProvenance?: GitHubFetchProvenance;
};

export type SoftDeleteScopedGitHubCommentProjectionInput = {
  organizationId: string;
  branchArtifactId: string;
  pullRequestDetailId: string;
  githubCommentId: string | number;
  deletedAt: Date;
  fetchProvenance?: GitHubFetchProvenance;
};

export type SoftDeleteGitHubCommentByRemoteIdInput =
  SoftDeleteScopedGitHubCommentProjectionInput & {
    threadKind: GitHubCommentThreadKind;
  };

export type SoftDeletedGitHubCommentRows = {
  commentIds: string[];
  threadIds: string[];
  deletedThreadCount: number;
};

export type UpsertGitHubProjectionResult = {
  threadId: string;
  commentIds: string[];
  createdThread?: { id: string; revision: number };
};
