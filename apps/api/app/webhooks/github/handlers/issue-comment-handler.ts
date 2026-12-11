import type {
  IssueCommentCreatedEvent,
  IssueCommentDeletedEvent,
  IssueCommentEditedEvent,
} from "@octokit/webhooks-types";
import { CommentSyncProvider } from "@repo/api/src/types/comment-thread-dto";
import {
  GitHubCommentThreadKind,
  GitHubLegacyCommentState,
  withDb,
} from "@repo/database";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { commentsService } from "@/app/comments/service";
import {
  ApplyExternalOutcome,
  type GitHubExternalEvent,
  GitHubExternalEventKind,
} from "@/app/comments/service/github/apply-external-events";
import { withGitHubCommentWriteRetry } from "@/app/comments/service/github/github-comment-write-retry";
import { gitHubExternalComment } from "@/app/comments/service/github/github-external-comment";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import { githubIssueSyncWebhookService } from "@/app/integrations/github/issue-sync/webhook-service";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import { githubAppWebhookFetchProvenance } from "@/lib/github-fetch-provenance";
import { resolveGitHubCommentOwner } from "../comment-owner-resolver";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "./branch-activity-producer";
import {
  type CommentWebhookPrContext,
  loadPrContextForCommentWebhook,
  webhookDeliveryReachedProjection,
} from "./pr-comment-context";

const HANDLED_ACTIONS = new Set<HandledIssueCommentEvent["action"]>([
  "created",
  "edited",
  "deleted",
]);

export type HandledIssueCommentEvent =
  | IssueCommentCreatedEvent
  | IssueCommentEditedEvent
  | IssueCommentDeletedEvent;

export async function handleIssueComment(
  event: HandledIssueCommentEvent,
  observationContext?: GitHubWebhookObservationContext
): Promise<Response> {
  const { action, comment, issue, repository } = event;
  const installationId = event.installation?.id;

  if (!issue.pull_request) {
    const organizationId = await githubIssueSyncWebhookService.enqueueComment(
      event,
      observationContext?.deliveryId ?? null
    );
    if (organizationId) {
      scheduleGitHubIssueSync(organizationId);
      return NextResponse.json({ message: "Issue comment queued", ok: true });
    }
    return NextResponse.json({
      message: "Ignoring non-PR issue comment",
      ok: true,
    });
  }

  if (!HANDLED_ACTIONS.has(action)) {
    return NextResponse.json({
      message: `Ignoring unhandled issue_comment action: ${action}`,
      ok: true,
    });
  }
  if (!installationId) {
    log.warn("[handleIssueComment] Missing installation on event", {
      action,
      commentId: comment.id,
      issueNumber: issue.number,
      repositoryFullName: repository.full_name,
    });
    return NextResponse.json(
      { message: "Missing installation", ok: false },
      { status: 400 }
    );
  }

  await withGitHubCommentWriteRetry(async () => {
    const afterCommit: (() => void)[] = [];
    await withDb.tx(async (tx) => {
      const ownerResolution = await resolveGitHubCommentOwner(tx, {
        installationId,
        repositoryId: repository.id,
        pullNumber: issue.number,
      });

      if (!ownerResolution.ok) {
        log.warn("[handleIssueComment] Owner resolution failed", {
          code: ownerResolution.code,
          installationId,
          githubRepoId: repository.id,
          repositoryFullName: repository.full_name,
          action,
          prNumber: issue.number,
        });
        return;
      }

      const existingPr = await loadPrContextForCommentWebhook(tx, {
        ownerResolution,
        prNumber: issue.number,
        action,
        logPrefix: "[handleIssueComment]",
      });

      if (!existingPr) {
        return;
      }

      if (!existingPr.isCurrentPullRequest) {
        await persistIssueCommentActivity(
          event,
          existingPr,
          ownerResolution.organizationId,
          observationContext
        );
        return;
      }

      const wroteProjection = await dispatchIssueCommentAction(action, {
        comment,
        issue,
        existingPr,
        organizationId: ownerResolution.organizationId,
        deferAfterCommit: (effect) => afterCommit.push(effect),
      });
      if (!wroteProjection) {
        return;
      }
      await persistIssueCommentActivity(
        event,
        existingPr,
        ownerResolution.organizationId,
        observationContext
      );
    });
    for (const effect of afterCommit) {
      effect();
    }
  });

  return NextResponse.json({
    message: "Event processed successfully",
    ok: true,
  });
}

type DispatchContext = {
  comment: HandledIssueCommentEvent["comment"];
  issue: HandledIssueCommentEvent["issue"];
  existingPr: CommentWebhookPrContext;
  organizationId: string;
  deferAfterCommit: (effect: () => void) => void;
};

async function dispatchIssueCommentAction(
  action: HandledIssueCommentEvent["action"],
  ctx: DispatchContext
): Promise<boolean> {
  const result = await commentsService.applyExternal(
    {
      provider: CommentSyncProvider.Github,
      organizationId: ctx.organizationId,
      branchArtifactId: ctx.existingPr.branchArtifactId,
      pullRequestDetailId: ctx.existingPr.id,
      fetchProvenance: githubAppWebhookFetchProvenance(),
      events: [issueCommentEvent(action, ctx.comment)],
    },
    ctx.deferAfterCommit
  );
  const outcome = result.outcomes[0] ?? ApplyExternalOutcome.NotFound;
  if (outcome === ApplyExternalOutcome.NotFound) {
    log.warn("[handleIssueComment] Comment not found for deletion", {
      githubCommentId: ctx.comment.id,
      prNumber: ctx.issue.number,
    });
  }
  return webhookDeliveryReachedProjection(outcome);
}

function issueCommentEvent(
  action: HandledIssueCommentEvent["action"],
  comment: HandledIssueCommentEvent["comment"]
): GitHubExternalEvent {
  if (action === "deleted") {
    return {
      kind: GitHubExternalEventKind.CommentDelete,
      threadKind: GitHubCommentThreadKind.ISSUE_COMMENT,
      githubCommentId: comment.id,
      providerUpdatedAt: new Date(comment.updated_at),
    };
  }
  return {
    kind: GitHubExternalEventKind.IssueCommentUpsert,
    htmlUrl: comment.html_url,
    legacyState: GitHubLegacyCommentState.PENDING,
    comment: gitHubExternalComment(comment),
  };
}

function persistIssueCommentActivity(
  event: HandledIssueCommentEvent,
  existingPr: CommentWebhookPrContext,
  organizationId: string,
  observationContext?: GitHubWebhookObservationContext
) {
  return persistGitHubBranchActivity({
    eventName: GitHubBranchActivityEventName.IssueComment,
    deliveryId: observationContext?.deliveryId,
    payload: event,
    attribution: {
      organizationId,
      branchArtifactId: existingPr.branchArtifactId,
      pullRequestDetailId: existingPr.id,
    },
  });
}
