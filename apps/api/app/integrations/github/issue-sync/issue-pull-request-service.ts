import {
  type GitHubIssuePullRequestMutation,
  GitHubIssueRelationLane,
  GitHubIssueSyncState,
} from "@repo/api/src/types/github-issue-sync";
import {
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { Result, Status } from "@repo/api/src/types/result";
import { type GitHubSyncRequest, withDb } from "@repo/database";
import {
  readIssueLinkPullRequest,
  readIssueRelationsPage,
  setIssueClosingPullRequest,
} from "@repo/github/issue-relations";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { checkpointClaim, claimLeaseFence, holdClaim } from "./claim-fence";
import { verifyIssuePublicationTarget } from "./publication-target";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const publicationSchema = z.object({
  artifactId: z.uuid(),
  pullRequestDetailId: z.uuid(),
  attached: z.boolean(),
  after: z.string().optional(),
  found: z.boolean().default(false),
  mutated: z.boolean().default(false),
  awaitingObservation: z.boolean().default(false),
});
export const githubIssuePullRequestService = {
  enqueue(
    organizationId: string,
    actorId: string,
    artifactId: string,
    input: GitHubIssuePullRequestMutation
  ): Promise<Result<true>> {
    return withDb.tx(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId,
          artifactId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
          organization: { githubIssueSyncConfig: { enabled: true } },
          repository: { removedAt: null },
        },
        select: { repositoryId: true },
      });
      const pr = await db.pullRequestDetail.findFirst({
        where: { id: input.pullRequestDetailId, organizationId },
        select: { id: true },
      });
      if (!(mirror && pr)) {
        return Result.err(Status.NotFound);
      }
      const actor = await db.user.findFirst({
        where: { id: actorId, organizationId, active: true },
        select: { id: true },
      });
      if (!actor) {
        return Result.err(Status.Forbidden);
      }
      const payload = { artifactId, ...input };
      const operationKey = `issue-pr:${artifactId}:${input.pullRequestDetailId}`;
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: mirror.repositoryId,
        operationKey,
        actorId,
        kind: GitHubSyncWorkKind.PublishClosingPullRequest,
        payload,
      });
      await db.gitHubIssueMirror.updateMany({
        where: { organizationId, artifactId },
        data: { state: GitHubIssueSyncState.Pending },
      });
      return Result.ok(true as const);
    });
  },
  async execute(claim: GitHubSyncRequest) {
    const input = publicationSchema.parse(claim.payload);
    const context = await withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          organization: { githubIssueSyncConfig: { enabled: true } },
          repository: { removedAt: null },
        },
        include: { repository: true },
      });
      const pr = await db.pullRequestDetail.findFirst({
        where: {
          id: input.pullRequestDetailId,
          organizationId: claim.organizationId,
        },
        select: {
          number: true,
          title: true,
          repositoryFullName: true,
          repository: { select: { owner: true, name: true } },
        },
      });
      const actor = claim.actorId
        ? await db.user.findFirst({
            where: {
              id: claim.actorId,
              organizationId: claim.organizationId,
              active: true,
            },
            select: { id: true },
          })
        : null;
      return mirror && pr && actor ? { mirror, pr, actor } : null;
    });
    if (!context) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const target =
      context.pr.repository ?? repositoryTarget(context.pr.repositoryFullName);
    if (!target) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.PullRequestRepositoryRequired,
        300
      );
      return;
    }
    const credential = await resolveGitHubUserCredential({
      organizationId: claim.organizationId,
      userId: context.actor.id,
      now: new Date(),
      capabilityScope: {
        normalizedTargetOwner: context.mirror.repository.owner,
        normalizedTargetRepo: context.mirror.repository.name,
      },
    });
    if (!credential.ok) {
      await githubSyncRequestQueue.reschedule(
        claim,
        `publication_${credential.denial}`,
        300
      );
      return;
    }
    const client = getUserTokenOctokit(credential.credential.token);
    if (!(await verifyIssuePublicationTarget(claim, client, context.mirror))) {
      return;
    }
    await publishPullRequestLink(claim, input, client, context.mirror, {
      ...target,
      number: context.pr.number,
      title: context.pr.title,
    });
  },
};

function repositoryTarget(fullName: string | null) {
  const parts = fullName?.split("/");
  return parts?.length === 2 && parts[0] && parts[1]
    ? { owner: parts[0], name: parts[1] }
    : null;
}

type PullRequestPublication = z.infer<typeof publicationSchema>;
function checkpointPullRequest(
  claim: GitHubSyncRequest,
  input: PullRequestPublication,
  keepClaim = false
) {
  return withDb((db) =>
    checkpointClaim(db, claim, claimLeaseFence, input, keepClaim)
  );
}
function acknowledgePullRequest(
  claim: GitHubSyncRequest,
  input: PullRequestPublication,
  repositoryId: string,
  title?: string
) {
  return withDb.tx(async (db) => {
    if (!(await holdClaim(db, claim, claimLeaseFence))) {
      return;
    }
    if (input.mutated) {
      await githubSyncNotificationService.activity(db, {
        organizationId: claim.organizationId,
        artifactId: input.artifactId,
        eventKey: `native-github-pr-link:${claim.id}`,
        type: NotificationType.PullRequestLinkChange,
        actorId: claim.actorId ?? undefined,
        source: NotificationSource.Native,
        occurredAt: new Date(),
        isInitialImport: false,
        isEcho: false,
        payload: { ...(title ? { snippet: title } : {}) },
      });
    }
    await githubSyncRequestQueue.enqueueLatest(claim.organizationId, {
      subjectKey: repositoryId,
      operationKey: `issue-relations:${input.artifactId}:${GitHubIssueRelationLane.ClosingPullRequests}`,
      kind: GitHubSyncWorkKind.IssueRelations,
      payload: {
        artifactId: input.artifactId,
        lane: GitHubIssueRelationLane.ClosingPullRequests,
        nodes: [],
        isEcho: input.mutated,
      },
    });
    await githubSyncRequestQueue.settle(claim);
  });
}

async function publishPullRequestLink(
  claim: GitHubSyncRequest,
  input: PullRequestPublication,
  client: Octokit,
  mirror: { nodeId: string; repositoryId: string },
  target: { owner: string; name: string; number: number; title: string | null }
) {
  const pr = await readIssueLinkPullRequest(client, {
    owner: target.owner,
    repo: target.name,
    number: target.number,
  });
  if (pr.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(
      claim,
      pr.status,
      "retryAfterSeconds" in pr
        ? (pr.retryAfterSeconds ?? undefined)
        : undefined
    );
    return;
  }
  const observed = await readIssueRelationsPage(
    client,
    mirror.nodeId,
    GitHubIssueRelationLane.ClosingPullRequests,
    input.after
  );
  if (observed.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(claim, observed.status);
    return;
  }
  const found =
    input.found ||
    observed.value.nodes.some((row) => row.id === pr.value.node_id);
  if (!found && observed.value.pageInfo.hasNextPage) {
    input.found = found;
    input.after = observed.value.pageInfo.endCursor ?? undefined;
    await checkpointPullRequest(claim, input);
    return;
  }
  if (found === input.attached) {
    await acknowledgePullRequest(
      claim,
      input,
      mirror.repositoryId,
      target.title ?? undefined
    );
    return;
  }
  if (input.awaitingObservation) {
    input.awaitingObservation = false;
    if (await checkpointPullRequest(claim, input, true)) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProviderWriteNotObserved,
        5
      );
    }
    return;
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return;
  }
  input.mutated = true;
  input.awaitingObservation = true;
  input.after = undefined;
  input.found = false;
  if (!(await checkpointPullRequest(claim, input, true))) {
    return;
  }
  const result = await setIssueClosingPullRequest(client, {
    issueId: mirror.nodeId,
    pullRequestId: pr.value.node_id,
    attached: input.attached,
    operationKey: claim.operationKey,
  });
  if (result.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(
      claim,
      result.status,
      "retryAfterSeconds" in result
        ? (result.retryAfterSeconds ?? undefined)
        : undefined
    );
    return;
  }
  await checkpointPullRequest(claim, input);
}
