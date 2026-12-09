import { GitHubCommentThreadKind } from "@repo/database";
import type {
  GitHubPullRequestIssueComment,
  GitHubPullRequestReviewComment,
} from "@repo/github";
import type { GitHubPullRequestReviewWithAuthor } from "@repo/github/pull-request-comment-lists";
import {
  gitHubLegacyStateFromReviewThreadResolved,
  gitHubThreadStatusFromReviewThreadResolved,
  groupReviewThreads,
  reviewThreadRoot,
} from "@/app/integrations/github/backfill-desired-projection";
import {
  GitHubExternalEventKind,
  type GitHubIssueCommentUpsertEvent,
  type GitHubListCleanupEvent,
  type GitHubReviewSummaryUpsertEvent,
  type GitHubReviewThreadUpsertEvent,
  type GitHubUpsertEvent,
} from "./apply-external-events";
import {
  gitHubExternalComment,
  gitHubExternalReviewComment,
  gitHubReviewThreadPosition,
} from "./github-external-comment";

export const RECONCILE_COMMENTS_PER_APPLY = 50;

export type ReconcileList<T> = {
  items: readonly T[];
  complete: boolean;
  shifted?: true;
  failed?: true;
};

export type ReconcileLists = {
  issueComments: ReconcileList<GitHubPullRequestIssueComment>;
  reviewComments: ReconcileList<GitHubPullRequestReviewComment>;
  reviews: ReconcileList<GitHubPullRequestReviewWithAuthor>;
  listedAt: Date;
};

export function reconcileUpsertEvents(
  lists: ReconcileLists
): GitHubUpsertEvent[] {
  const revive = (list: ReconcileList<unknown>) =>
    list.complete ? lists.listedAt : undefined;
  const events: GitHubUpsertEvent[] = [
    ...lists.issueComments.items.map((comment) =>
      issueCommentEvent(comment, revive(lists.issueComments))
    ),
    ...reviewThreadEvents(
      lists.reviewComments.items,
      revive(lists.reviewComments)
    ),
    ...lists.reviews.items.flatMap((review) =>
      reviewSummaryEvents(review, revive(lists.reviews))
    ),
  ];
  return events.map((event) => ({ ...event, listedAt: lists.listedAt }));
}

export function reconcileCleanupEvents(
  lists: ReconcileLists
): GitHubListCleanupEvent[] {
  const cleanups: GitHubListCleanupEvent[] = [];
  if (lists.issueComments.complete) {
    cleanups.push(
      cleanupEvent(
        GitHubCommentThreadKind.ISSUE_COMMENT,
        lists.issueComments.items.map((comment) => comment.id),
        lists.listedAt
      )
    );
  }
  if (lists.reviewComments.complete) {
    cleanups.push(
      cleanupEvent(
        GitHubCommentThreadKind.REVIEW_THREAD,
        lists.reviewComments.items.map((comment) => comment.id),
        lists.listedAt
      )
    );
  }
  if (lists.reviews.complete) {
    cleanups.push(
      cleanupEvent(
        GitHubCommentThreadKind.REVIEW_SUMMARY,
        lists.reviews.items
          .filter((review) => isStoredReviewSummary(review))
          .map((review) => review.id),
        lists.listedAt
      )
    );
  }
  return cleanups;
}

export function chunkReconcileEvents(
  events: readonly GitHubUpsertEvent[],
  budget: number = RECONCILE_COMMENTS_PER_APPLY
): GitHubUpsertEvent[][] {
  const chunks: GitHubUpsertEvent[][] = [];
  let chunk: GitHubUpsertEvent[] = [];
  let comments = 0;
  for (const event of events.flatMap((e) => splitThread(e, budget))) {
    const size = eventCommentCount(event);
    if (chunk.length > 0 && comments + size > budget) {
      chunks.push(chunk);
      chunk = [];
      comments = 0;
    }
    chunk.push(event);
    comments += size;
  }
  if (chunk.length > 0) {
    chunks.push(chunk);
  }
  return chunks;
}

function splitThread(
  event: GitHubUpsertEvent,
  budget: number
): GitHubUpsertEvent[] {
  if (
    event.kind !== GitHubExternalEventKind.ReviewThreadUpsert ||
    event.comments.length <= budget
  ) {
    return [event];
  }
  const parts: GitHubUpsertEvent[] = [];
  for (let start = 0; start < event.comments.length; start += budget) {
    parts.push({
      ...event,
      comments: event.comments.slice(start, start + budget),
    });
  }
  return parts;
}

function eventCommentCount(event: GitHubUpsertEvent): number {
  return event.kind === GitHubExternalEventKind.ReviewThreadUpsert
    ? event.comments.length
    : 1;
}

function issueCommentEvent(
  comment: GitHubPullRequestIssueComment,
  reviveDeletedBefore: Date | undefined
): GitHubIssueCommentUpsertEvent {
  return {
    kind: GitHubExternalEventKind.IssueCommentUpsert,
    ...(reviveDeletedBefore ? { reviveDeletedBefore } : {}),
    htmlUrl: comment.html_url,
    comment: gitHubExternalComment(comment),
  };
}

function reviewThreadEvents(
  comments: readonly GitHubPullRequestReviewComment[],
  reviveDeletedBefore: Date | undefined
): GitHubReviewThreadUpsertEvent[] {
  return groupReviewThreads(comments).map((ordered) => {
    const root = reviewThreadRoot(ordered);
    const metadata = root.review_thread_node_id
      ? root
      : (ordered.find((comment) => comment.review_thread_node_id) ?? root);
    return {
      kind: GitHubExternalEventKind.ReviewThreadUpsert,
      ...(reviveDeletedBefore ? { reviveDeletedBefore } : {}),
      reviewThreadId: metadata.review_thread_node_id,
      reviewId: root.pull_request_review_id
        ? String(root.pull_request_review_id)
        : null,
      rootCommentId: root.in_reply_to_id ?? root.id,
      position: gitHubReviewThreadPosition(root),
      htmlUrl: root.html_url,
      legacyState: gitHubLegacyStateFromReviewThreadResolved(
        metadata.review_thread_is_resolved
      ),
      resolutionStatus: gitHubThreadStatusFromReviewThreadResolved(
        metadata.review_thread_is_resolved
      ),
      comments: ordered.map(gitHubExternalReviewComment),
    };
  });
}

function reviewSummaryEvents(
  review: GitHubPullRequestReviewWithAuthor,
  reviveDeletedBefore: Date | undefined
): GitHubReviewSummaryUpsertEvent[] {
  if (!(isStoredReviewSummary(review) && review.submitted_at)) {
    return [];
  }
  const submittedAt = new Date(review.submitted_at);
  return [
    {
      kind: GitHubExternalEventKind.ReviewSummaryUpsert,
      ...(reviveDeletedBefore ? { reviveDeletedBefore } : {}),
      reviewId: review.id,
      htmlUrl: review.html_url,
      comment: {
        githubCommentId: review.id,
        htmlUrl: review.html_url,
        bodyMarkdown: review.body ?? "",
        author: review.author,
        createdAt: submittedAt,
        providerUpdatedAt: submittedAt,
      },
    },
  ];
}

function isStoredReviewSummary(
  review: GitHubPullRequestReviewWithAuthor
): boolean {
  return Boolean(review.body?.trim() && review.submitted_at);
}

function cleanupEvent(
  threadKind: GitHubCommentThreadKind,
  ids: readonly number[],
  listedAt: Date
): GitHubListCleanupEvent {
  return {
    kind: GitHubExternalEventKind.ListCleanup,
    threadKind,
    liveGithubCommentIds: new Set(ids.map(String)),
    listedAt,
    maxComments: RECONCILE_COMMENTS_PER_APPLY,
  };
}
