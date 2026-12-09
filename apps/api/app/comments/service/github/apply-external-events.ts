import type { CommentSyncProvider } from "@repo/api/src/types/comment-thread-dto";
import type {
  GitHubCommentThreadKind,
  GitHubLegacyCommentState,
  ThreadStatus,
} from "@repo/database";
import type { ExternalGitHubUser } from "@/app/comments/external-authors";
import type { GitHubFetchProvenance } from "@/lib/github-fetch-provenance";
import type { GitHubReviewThreadResolutionAttribution } from "../thread-resolution";
import type { GitHubReviewThreadPosition } from "./github-projection-contract";

export const GitHubExternalEventKind = {
  ReviewThreadUpsert: "review_thread_upsert",
  IssueCommentUpsert: "issue_comment_upsert",
  ReviewSummaryUpsert: "review_summary_upsert",
  CommentDelete: "comment_delete",
  ListCleanup: "list_cleanup",
  ThreadStatus: "thread_status",
} as const;
export type GitHubExternalEventKind =
  (typeof GitHubExternalEventKind)[keyof typeof GitHubExternalEventKind];

export type GitHubExternalComment = {
  githubCommentId: string | number;
  githubInReplyToCommentId?: string | number | null;
  htmlUrl: string | null;
  bodyMarkdown: string;
  author: ExternalGitHubUser | null;
  createdAt: Date;
  providerUpdatedAt: Date;
};

type UpsertFields = {
  reviveDeletedBefore?: Date;
  listedAt?: Date;
  htmlUrl?: string | null;
  legacyState?: GitHubLegacyCommentState | null;
  resolutionStatus?: ThreadStatus | null;
};

export type GitHubReviewThreadUpsertEvent = UpsertFields & {
  kind: typeof GitHubExternalEventKind.ReviewThreadUpsert;
  reviewThreadId: string | null;
  reviewId: string | null;
  rootCommentId: string | number;
  position: GitHubReviewThreadPosition;
  comments: GitHubExternalComment[];
  threadFieldsFromReply?: boolean;
};

export type GitHubIssueCommentUpsertEvent = UpsertFields & {
  kind: typeof GitHubExternalEventKind.IssueCommentUpsert;
  comment: GitHubExternalComment;
};

export type GitHubReviewSummaryUpsertEvent = UpsertFields & {
  kind: typeof GitHubExternalEventKind.ReviewSummaryUpsert;
  reviewId: string | number;
  comment: GitHubExternalComment;
  asSubmitted?: true;
};

export type GitHubCommentDeleteEvent = {
  kind: typeof GitHubExternalEventKind.CommentDelete;
  threadKind: GitHubCommentThreadKind;
  githubCommentId: string | number;
  providerUpdatedAt: Date | null;
};

export type GitHubListCleanupEvent = {
  kind: typeof GitHubExternalEventKind.ListCleanup;
  threadKind: GitHubCommentThreadKind;
  liveGithubCommentIds: ReadonlySet<string>;
  listedAt: Date;
  maxComments: number;
};

export type GitHubThreadStatusEvent = {
  kind: typeof GitHubExternalEventKind.ThreadStatus;
  threadExternalId: string;
  resolved: boolean;
  resolvedAt: Date;
  resolvedById?: string | null;
  attribution?: GitHubReviewThreadResolutionAttribution;
};

export type GitHubUpsertEvent =
  | GitHubReviewThreadUpsertEvent
  | GitHubIssueCommentUpsertEvent
  | GitHubReviewSummaryUpsertEvent;

export type GitHubExternalEvent =
  | GitHubUpsertEvent
  | GitHubCommentDeleteEvent
  | GitHubListCleanupEvent
  | GitHubThreadStatusEvent;

export type ApplyExternalInput = {
  provider: typeof CommentSyncProvider.Github;
  organizationId: string;
  branchArtifactId: string;
  pullRequestDetailId: string;
  fetchProvenance?: GitHubFetchProvenance;
  events: readonly GitHubExternalEvent[];
};

export const ApplyExternalOutcome = {
  Applied: "applied",
  Unchanged: "unchanged",
  RejectedOlder: "rejected_older",
  RejectedDeleted: "rejected_deleted",
  RejectedFuture: "rejected_future",
  NotFound: "not_found",
  NoWrite: "no_write",
} as const;
export type ApplyExternalOutcome =
  (typeof ApplyExternalOutcome)[keyof typeof ApplyExternalOutcome];

export type ApplyExternalResult = {
  outcomes: ApplyExternalOutcome[];
  changedThreadIds: string[];
  retractedComments?: number;
};
