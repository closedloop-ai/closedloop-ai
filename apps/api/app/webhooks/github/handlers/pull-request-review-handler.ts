import type {
  PullRequestReviewDismissedEvent,
  PullRequestReviewEditedEvent,
  PullRequestReviewSubmittedEvent,
} from "@octokit/webhooks-types";
import { LinkType } from "@repo/api/src/types/artifact";
import { CommentSyncProvider } from "@repo/api/src/types/comment-thread-dto";
import { ReviewDecision } from "@repo/api/src/types/document";
import {
  ArtifactType,
  GitHubCommentThreadKind,
  GitHubInstallationStatus,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";

import { emitBranchDetailChanged } from "@/app/branches/branch-detail-signal";
import { commentsService } from "@/app/comments/service";
import {
  type GitHubCommentDeleteEvent,
  GitHubExternalEventKind,
  type GitHubReviewSummaryUpsertEvent,
} from "@/app/comments/service/github/apply-external-events";
import { withGitHubCommentWriteRetry } from "@/app/comments/service/github/github-comment-write-retry";
import { persistLatestGitHubPRReview } from "@/app/integrations/github/pr-review-projection";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import {
  gitHubFetchProvenanceData,
  githubAppWebhookFetchProvenance,
} from "@/lib/github-fetch-provenance";
import { recomputeAndUpdateAggregate } from "@/lib/review-decision-utils";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "./branch-activity-producer";
import {
  branchCurrentPullRequestDetailId,
  isBranchCurrentPullRequest,
} from "./pr-comment-context";

export type HandledPullRequestReviewEvent =
  | PullRequestReviewSubmittedEvent
  | PullRequestReviewEditedEvent
  | PullRequestReviewDismissedEvent;

const HANDLED_ACTIONS = new Set(["submitted", "edited", "dismissed"]);

function mapReviewStateToDecision(state: string): ReviewDecision | null {
  switch (state.toUpperCase()) {
    case "APPROVED":
      return ReviewDecision.Approved;
    case "CHANGES_REQUESTED":
      return ReviewDecision.ChangesRequested;
    case "COMMENTED":
      return ReviewDecision.Commented;
    default:
      return null;
  }
}

async function handleSubmittedReview(
  tx: TransactionClient,
  review: HandledPullRequestReviewEvent["review"],
  pull_request: HandledPullRequestReviewEvent["pull_request"],
  existingPr: {
    id: string;
    documentId: string | null;
    reviewDecision: string | null;
    document: { slug: string } | null;
  }
): Promise<void> {
  const reviewDecision = mapReviewStateToDecision(review.state);
  if (!reviewDecision) {
    log.warn("[handlePullRequestReview] Unrecognized review state", {
      reviewState: review.state,
      reviewId: review.id,
      prNumber: pull_request.number,
    });
    return;
  }

  const reviewerLogin = review.user?.login;
  if (!reviewerLogin) {
    log.warn("[handlePullRequestReview] Review has no user login", {
      reviewId: review.id,
      prNumber: pull_request.number,
    });
    return;
  }

  const fetchProvenance = gitHubFetchProvenanceData(
    githubAppWebhookFetchProvenance()
  );
  await persistLatestGitHubPRReview(tx, {
    pullRequestId: existingPr.id,
    githubReviewId: String(review.id),
    authorLogin: reviewerLogin,
    authorAvatarUrl: review.user?.avatar_url ?? null,
    state: reviewDecision,
    body: review.body ?? null,
    htmlUrl: review.html_url,
    submittedAt: review.submitted_at
      ? new Date(review.submitted_at)
      : new Date(),
    ...fetchProvenance,
  });

  const aggregateDecision = await recomputeAndUpdateAggregate(
    tx,
    existingPr.id
  );

  log.debug(
    "[handlePullRequestReview] Updated per-reviewer and aggregate review decision",
    {
      prNumber: pull_request.number,
      reviewerLogin,
      reviewerDecision: reviewDecision,
      previousAggregate: existingPr.reviewDecision,
      newAggregate: aggregateDecision,
    }
  );
}

async function handleDismissedReview(
  tx: TransactionClient,
  review: HandledPullRequestReviewEvent["review"],
  pull_request: HandledPullRequestReviewEvent["pull_request"],
  existingPr: {
    id: string;
    documentId: string | null;
    reviewDecision: string | null;
    document: { slug: string } | null;
  }
): Promise<void> {
  const reviewerLogin = review.user?.login;

  if (reviewerLogin) {
    const fetchProvenance = gitHubFetchProvenanceData(
      githubAppWebhookFetchProvenance()
    );
    await persistLatestGitHubPRReview(tx, {
      pullRequestId: existingPr.id,
      githubReviewId: String(review.id),
      authorLogin: reviewerLogin,
      authorAvatarUrl: review.user?.avatar_url ?? null,
      state: ReviewDecision.Dismissed,
      body: review.body ?? null,
      htmlUrl: review.html_url,
      submittedAt: review.submitted_at
        ? new Date(review.submitted_at)
        : new Date(),
      ...fetchProvenance,
    });
  }

  const aggregateDecision = await recomputeAndUpdateAggregate(
    tx,
    existingPr.id
  );

  log.debug("[handlePullRequestReview] Review dismissed", {
    prNumber: pull_request.number,
    reviewerLogin,
    previousAggregate: existingPr.reviewDecision,
    newAggregate: aggregateDecision,
  });
}

export async function handlePullRequestReview(
  event: HandledPullRequestReviewEvent,
  observationContext?: GitHubWebhookObservationContext
): Promise<Response> {
  const { action, review, pull_request, repository } = event;
  const installationId = event.installation?.id;

  if (!HANDLED_ACTIONS.has(action)) {
    log.debug("[handlePullRequestReview] Skipping unhandled action", {
      action,
      prNumber: pull_request.number,
      repositoryFullName: repository.full_name,
    });
    return NextResponse.json({
      message: `Ignoring unhandled pull_request_review action: ${action}`,
      ok: true,
    });
  }

  log.debug("[handlePullRequestReview] Processing pull_request_review event", {
    action,
    reviewId: review.id,
    reviewState: review.state,
    prNumber: pull_request.number,
    repositoryId: repository.id,
  });

  const persisted = await withDb.tx(async (tx) => {
    const repo = await tx.gitHubInstallationRepository.findFirst({
      where: {
        githubRepoId: String(repository.id),
        fullName: repository.full_name,
        removedAt: null,
        installation: {
          installationId: String(installationId),
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: {
        id: true,
        installation: { select: { organizationId: true } },
      },
    });

    if (!repo) {
      log.warn("[handlePullRequestReview] Repository not found in database", {
        githubRepoId: repository.id,
        repositoryFullName: repository.full_name,
        action,
        prNumber: pull_request.number,
      });
      return null;
    }

    const prDetail = await tx.pullRequestDetail.findUnique({
      where: {
        repositoryId_number: {
          repositoryId: repo.id,
          number: pull_request.number,
        },
      },
      select: {
        id: true,
        artifactId: true,
        branchArtifactId: true,
        reviewDecision: true,
        artifact: {
          select: {
            targetLinks: {
              where: {
                linkType: LinkType.Produces,
                source: { type: ArtifactType.DOCUMENT },
              },
              select: {
                source: { select: { id: true, slug: true } },
              },
              orderBy: { createdAt: "asc" },
              take: 1,
            },
          },
        },
        branchArtifact: {
          select: {
            branch: { select: { currentPullRequestDetailId: true } },
            targetLinks: {
              where: {
                linkType: LinkType.Produces,
                source: { type: ArtifactType.DOCUMENT },
              },
              select: {
                source: { select: { id: true, slug: true } },
              },
              orderBy: { createdAt: "asc" },
              take: 1,
            },
          },
        },
      },
    });

    if (!prDetail) {
      log.warn("[handlePullRequestReview] Pull request not found in database", {
        repositoryId: repo.id,
        prNumber: pull_request.number,
        action,
        reason: "PR may have been created outside Symphony workflow",
      });
      return null;
    }

    const ownerArtifact = prDetail.branchArtifact ?? prDetail.artifact;
    const linkedDoc = ownerArtifact?.targetLinks[0]?.source ?? null;
    const existingPr = {
      id: prDetail.id,
      documentId: linkedDoc?.id ?? null,
      reviewDecision: prDetail.reviewDecision,
      document: linkedDoc ? { slug: linkedDoc.slug ?? "" } : null,
    };

    if (action === "submitted") {
      await handleSubmittedReview(tx, review, pull_request, existingPr);
    } else if (action === "dismissed") {
      await handleDismissedReview(tx, review, pull_request, existingPr);
    }
    const organizationId = repo.installation?.organizationId;
    if (!organizationId) {
      return null;
    }
    await persistGitHubBranchActivity({
      eventName: GitHubBranchActivityEventName.PullRequestReview,
      deliveryId: observationContext?.deliveryId,
      payload: event,
      attribution: {
        organizationId,
        branchArtifactId: prDetail.branchArtifactId,
        pullRequestDetailId: prDetail.id,
      },
    });
    await emitBranchDetailChanged(
      tx,
      organizationId,
      prDetail.branchArtifactId
    );
    return {
      summaryScope: {
        organizationId,
        branchArtifactId: prDetail.branchArtifactId,
        pullRequestDetailId: prDetail.id,
        isCurrentPullRequest: isBranchCurrentPullRequest(
          branchCurrentPullRequestDetailId(prDetail.branchArtifact.branch),
          prDetail.id
        ),
      },
    };
  });
  if (persisted) {
    await applyReviewSummary(action, review, persisted.summaryScope);
  }

  log.debug(
    "[handlePullRequestReview] Successfully processed pull_request_review event",
    {
      action,
      reviewId: review.id,
      prNumber: pull_request.number,
      githubRepoId: repository.id,
    }
  );

  return NextResponse.json({
    message: "Event processed successfully",
    ok: true,
  });
}

async function applyReviewSummary(
  action: HandledPullRequestReviewEvent["action"],
  review: HandledPullRequestReviewEvent["review"],
  scope: {
    organizationId: string;
    branchArtifactId: string;
    pullRequestDetailId: string;
    isCurrentPullRequest: boolean;
  }
): Promise<void> {
  if (
    action === "dismissed" ||
    !scope.isCurrentPullRequest ||
    !review.submitted_at
  ) {
    return;
  }
  const event = reviewSummaryEvent(action, review, review.submitted_at);
  if (!event) {
    return;
  }
  await withGitHubCommentWriteRetry(() =>
    commentsService.applyExternal({
      provider: CommentSyncProvider.Github,
      organizationId: scope.organizationId,
      branchArtifactId: scope.branchArtifactId,
      pullRequestDetailId: scope.pullRequestDetailId,
      fetchProvenance: githubAppWebhookFetchProvenance(),
      events: [event],
    })
  );
}

function reviewSummaryEvent(
  action: "submitted" | "edited",
  review: HandledPullRequestReviewEvent["review"],
  submittedAt: string
): GitHubReviewSummaryUpsertEvent | GitHubCommentDeleteEvent | null {
  if (review.body?.trim()) {
    return {
      kind: GitHubExternalEventKind.ReviewSummaryUpsert,
      ...(action === "submitted"
        ? { asSubmitted: true }
        : { reviveDeletedBefore: new Date() }),
      reviewId: review.id,
      htmlUrl: review.html_url,
      comment: {
        githubCommentId: review.id,
        htmlUrl: review.html_url,
        bodyMarkdown: review.body,
        author: review.user,
        createdAt: new Date(submittedAt),
        providerUpdatedAt: new Date(submittedAt),
      },
    };
  }
  if (action !== "edited") {
    return null;
  }
  return {
    kind: GitHubExternalEventKind.CommentDelete,
    threadKind: GitHubCommentThreadKind.REVIEW_SUMMARY,
    githubCommentId: review.id,
    providerUpdatedAt: new Date(submittedAt),
  };
}
