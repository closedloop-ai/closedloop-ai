import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import {
  readRepositoryIssue,
  readRepositoryIssuePage,
} from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { v7 } from "uuid";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { jsonObjectSchema } from "@/lib/json-schema";
import { claimGenerationFence, holdClaim } from "./claim-fence";
import { githubIssueCommentInventoryService } from "./comment-inventory-service";
import { publicationService } from "./comment-publication-service";
import { githubSyncFailureNotificationService } from "./failure-notification-service";
import { importGitHubIssue } from "./import-issue";
import { githubIssueCreateService } from "./issue-create-service";
import { githubIssueHierarchyService } from "./issue-hierarchy-service";
import { githubIssueMetadataService } from "./issue-metadata-service";
import { githubIssueProjectMembershipService } from "./issue-project-membership-service";
import { githubIssuePublicationService } from "./issue-publication-service";
import { githubIssuePullRequestService } from "./issue-pull-request-service";
import { githubIssueRelationsService } from "./issue-relations-service";
import { githubIssueStateProjectionService } from "./issue-state-projection-service";
import { githubNativeProjectMembershipService } from "./native-project-membership-service";
import { githubNativeProjectFieldService } from "./project-field-mutation-service";
import { githubProjectFieldResolutionService } from "./project-field-resolution-service";
import { githubProjectFieldSourceService } from "./project-field-source-service";
import { githubProjectInventoryService } from "./project-inventory-service";
import { githubProjectPublicationService } from "./project-publication-service";
import { githubProjectReadService } from "./project-read-service";
import { githubPullRequestIssueReferencesService } from "./pull-request-issue-references-service";
import {
  type GitHubSyncAttempt,
  githubSyncRequestQueue,
} from "./request-queue";
import { githubIssueStatusMappingWorker } from "./status-mapping-worker";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const repositoryRequestSchema = z.object({ repositoryId: z.uuid() });

export const githubIssueSyncWorker = {
  async run(organizationId: string, deadline = Date.now() + 15_000) {
    while (Date.now() < deadline) {
      const claim = await githubSyncRequestQueue.claim(organizationId);
      if (!claim) {
        return;
      }
      try {
        await githubSyncRequestQueue.runAttempt(claim, (attempt) =>
          attemptClaim(claim, attempt)
        );
      } finally {
        await githubSyncRequestQueue.release(claim);
      }
    }
  },
};

async function attemptClaim(
  claim: GitHubSyncRequest,
  attempt: GitHubSyncAttempt
) {
  try {
    await executeClaim(claim);
    if (!attempt.rescheduled) {
      await githubSyncRequestQueue.completeAttempt(claim);
    }
    await githubIssueStateProjectionService.refresh(claim);
  } catch (error) {
    if (!attempt.failureRecorded) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.SyncOperationFailed
      );
    }
    log.error("[github-issue-sync] Durable operation failed", {
      organizationId: claim.organizationId,
      requestId: claim.id,
      kind: claim.kind,
      error: parseError(error),
    });
  }
}

async function processSourceClaim(claim: GitHubSyncRequest) {
  const organizationId = claim.organizationId;
  const payload = repositoryRequestSchema.parse(claim.payload);
  const repository = await withDb((db) =>
    db.gitHubInstallationRepository.findFirst({
      where: {
        id: payload.repositoryId,
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      include: { installation: true, issueSync: true },
    })
  );
  if (!repository) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.RepositoryUnavailable,
      300
    );
    return;
  }
  if (claim.kind === GitHubSyncWorkKind.IssueSnapshot) {
    const snapshot = z
      .object({ source: jsonObjectSchema })
      .safeParse(claim.payload);
    if (snapshot.success) {
      await applyIssueSourceClaim(claim, repository.id, snapshot.data.source);
      return;
    }
  }
  const client = await acquireInstallationClient(
    repository.installation.installationId
  );
  if (client.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(claim, client.status);
    return;
  }
  if (claim.kind === GitHubSyncWorkKind.Issue) {
    const live = z
      .object({ issueNumber: z.number().int().positive().safe() })
      .parse(claim.payload);
    const result = await readRepositoryIssue(client.value, {
      owner: repository.owner,
      repo: repository.name,
      issueNumber: live.issueNumber,
    });
    if (result.status === GitHubProviderResultStatus.Success) {
      await applyIssueSourceClaim(claim, repository.id, result.value);
    } else {
      await githubSyncRequestQueue.reschedule(
        claim,
        result.status,
        "retryAfterSeconds" in result
          ? (result.retryAfterSeconds ?? undefined)
          : undefined
      );
    }
    return;
  }
  const page = repository.issueSync?.issuePage ?? 1;
  const cursor = repository.issueSync?.issueCursor ?? null;
  if (page === 1 && !cursor && repository.issueSync?.scanStartedAt) {
    await githubIssueStateProjectionService.refreshRepository(
      organizationId,
      repository.id
    );
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.HistoricalImportPending,
      60
    );
    return;
  }
  const scanStartedAt = repository.issueSync?.scanStartedAt ?? new Date();
  const since = scanSince(cursor, repository.issueSync?.lastSyncedAt);

  const result = await readRepositoryIssuePage(
    client.value,
    { owner: repository.owner, repo: repository.name },
    page,
    since?.toISOString()
  );
  if (result.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(claim, result.status);
    return;
  }
  const position = nextScanPosition(page, since, result.value);
  try {
    await withDb.tx(async (db) => {
      if (!(await holdClaim(db, claim, claimGenerationFence))) {
        return;
      }
      await db.gitHubSyncRequest.createMany({
        data: result.value.issues.map((issue) => ({
          id: v7(),
          organizationId,
          subjectKey: repository.id,
          operationKey: `issue-snapshot:${issue.node_id}:${issue.updated_at}`,
          kind: GitHubSyncWorkKind.IssueSnapshot,
          payload: {
            repositoryId: repository.id,
            issueNumber: issue.number,
            source: jsonObjectSchema.parse(issue),
          },
        })),
        skipDuplicates: true,
      });
      await db.gitHubIssueSyncRepository.updateMany({
        where: { repositoryId: repository.id, organizationId },
        data: {
          issuePage: position.page,
          issueCursor: position.cursor,
          scanStartedAt,
          state: GitHubIssueSyncState.Syncing,
          lastError: null,
        },
      });
      await db.gitHubSyncRequest.updateMany({
        where: claimGenerationFence(claim),
        data: {
          claimedAt: null,
          nextAttemptAt: new Date(
            Date.now() + (result.value.nextPage ? 0 : REPOSITORY_POLL_MS)
          ),
        },
      });
    });
  } catch (error) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.IssueImportFailed
    );
    throw error;
  }
}

const claimHandlers: Partial<
  Record<GitHubSyncWorkKind, (claim: GitHubSyncRequest) => Promise<void>>
> = {
  [GitHubSyncWorkKind.StatusMapping]: (claim) =>
    githubIssueStatusMappingWorker.execute(claim),
  [GitHubSyncWorkKind.ProjectInventory]: (claim) =>
    githubProjectInventoryService.execute(claim),
  [GitHubSyncWorkKind.IssueHierarchy]: (claim) =>
    githubIssueHierarchyService.execute(claim),
  [GitHubSyncWorkKind.PublishIssueMetadata]: (claim) =>
    githubIssueMetadataService.execute(claim),
  [GitHubSyncWorkKind.NativeFieldMutation]: (claim) =>
    githubNativeProjectFieldService.execute(claim),
  [GitHubSyncWorkKind.ProjectFields]: (claim) =>
    githubProjectFieldSourceService.execute(claim),
  [GitHubSyncWorkKind.ProjectFieldResolution]: (claim) =>
    githubProjectFieldResolutionService.executeResolution(claim),
  [GitHubSyncWorkKind.NotifyFailure]: (claim) =>
    githubSyncFailureNotificationService.execute(claim),
  [GitHubSyncWorkKind.NativeProjectMembership]: (claim) =>
    githubNativeProjectMembershipService.execute(claim),
  [GitHubSyncWorkKind.CreateIssue]: (claim) =>
    githubIssueCreateService.execute(claim),
  [GitHubSyncWorkKind.PublishClosingPullRequest]: (claim) =>
    githubIssuePullRequestService.execute(claim),
  [GitHubSyncWorkKind.PublishProject]: (claim) =>
    githubProjectPublicationService.execute(claim),
  [GitHubSyncWorkKind.Project]: (claim) =>
    githubProjectReadService.execute(claim),
  [GitHubSyncWorkKind.PullRequestIssueReferences]: (claim) =>
    githubPullRequestIssueReferencesService.execute(claim),
  [GitHubSyncWorkKind.IssueRelations]: (claim) =>
    githubIssueRelationsService.execute(claim),
  [GitHubSyncWorkKind.IssueProjectMembership]: (claim) =>
    githubIssueProjectMembershipService.execute(claim),
  [GitHubSyncWorkKind.CommentEvent]: (claim) =>
    githubIssueCommentInventoryService.applyEvent(claim),
  [GitHubSyncWorkKind.CommentInventory]: (claim) =>
    githubIssueCommentInventoryService.execute(claim),
  [GitHubSyncWorkKind.PublishComment]: (claim) =>
    publicationService.execute(claim),
  [GitHubSyncWorkKind.PublishIssue]: (claim) =>
    githubIssuePublicationService.execute(claim),
};

async function executeClaim(claim: GitHubSyncRequest) {
  const handler = claimHandlers[claim.kind as GitHubSyncWorkKind];
  if (handler) {
    await handler(claim);
    return;
  }
  if (
    claim.kind === GitHubSyncWorkKind.Repository ||
    claim.kind === GitHubSyncWorkKind.Issue ||
    claim.kind === GitHubSyncWorkKind.IssueSnapshot
  ) {
    await processSourceClaim(claim);
    return;
  }
  await githubSyncRequestQueue.reschedule(
    claim,
    GitHubSyncRequestReason.OperationNotReady,
    60
  );
}

async function applyIssueSourceClaim(
  claim: GitHubSyncRequest,
  repositoryId: string,
  source: unknown
) {
  const effects: Array<() => Promise<void>> = [];
  await withDb.tx(async (db) => {
    if (!(await holdClaim(db, claim, claimGenerationFence))) {
      return;
    }
    await importGitHubIssue(claim.organizationId, repositoryId, source, {
      defer: (effect) => effects.push(effect),
      historical: claim.kind === GitHubSyncWorkKind.IssueSnapshot,
    });
    await githubSyncRequestQueue.settle(claim);
  });
  for (const effect of effects) {
    await effect();
  }
}

const REPOSITORY_POLL_MS = 15 * 60_000;

function scanSince(cursor: Date | null, lastSyncedAt: Date | null | undefined) {
  if (cursor) {
    return cursor;
  }
  return lastSyncedAt ? new Date(lastSyncedAt.getTime() - 60_000) : undefined;
}

function nextScanPosition(
  page: number,
  since: Date | undefined,
  value: { nextPage?: number; lastUpdatedAt?: string }
) {
  if (!value.nextPage) {
    return { page: 1, cursor: null };
  }
  const last = value.lastUpdatedAt ? new Date(value.lastUpdatedAt) : null;
  if (last && !(since && last.getTime() <= since.getTime())) {
    return { page: 1, cursor: last };
  }
  return { page: page + 1, cursor: since ?? null };
}
