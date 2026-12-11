import {
  type GitHubInstallationRepository,
  type GitHubIssueMirror,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import { gitHubIssueCommentPayloadSchema } from "@repo/github/issues";
import { toGitHubProviderFailure } from "@repo/github/provider-error-classification";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { readPullRequestIssueCommentPages } from "@repo/github/pull-request-comment-pages";
import type { Octokit } from "@repo/github/user-token-auth";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { claimGenerationFence } from "./claim-fence";
import { githubIssueCommentImportService } from "./comment-import-service";
import { githubIssueCommentBaselineBody } from "./comment-observation";
import { retryProviderFailure } from "./provider-failure-retry";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const inventorySchema = z.object({
  artifactId: z.uuid(),
  page: z.number().int().positive().safe().default(1),
  historical: z.boolean().default(true),
});

export const githubIssueCommentInventoryService = {
  async applyEvent(claim: GitHubSyncRequest) {
    const input = z
      .object({
        repositoryId: z.uuid(),
        issueNumber: z.number().int().positive().safe(),
        comment: gitHubIssueCommentPayloadSchema,
        deleted: z.boolean(),
      })
      .parse(claim.payload);
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          repositoryId: input.repositoryId,
          number: input.issueNumber,
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
        select: {
          artifactId: true,
          repository: {
            select: {
              owner: true,
              name: true,
              installation: { select: { installationId: true } },
            },
          },
          comments: {
            where: {
              organizationId: claim.organizationId,
              providerId: String(input.comment.id),
              comment: { deletedAt: { not: null } },
            },
            select: { id: true },
            take: 1,
          },
        },
      })
    );
    if (!mirror) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.IssueNotImported
      );
      return;
    }
    if (mirror.comments.length > 0) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    let comment = input.comment;
    if (!input.deleted) {
      const client = await acquireInstallationClient(
        mirror.repository.installation.installationId
      );
      if (client.status !== GitHubProviderResultStatus.Success) {
        await githubSyncRequestQueue.reschedule(claim, client.status);
        return;
      }
      const live = await readCurrentComment(
        client.value,
        mirror.repository,
        comment.id
      );
      if (live.status !== GitHubProviderResultStatus.Success) {
        await retryProviderFailure(claim, live);
        return;
      }
      comment = live.value;
    }
    await githubIssueCommentImportService.import(
      claim.organizationId,
      mirror.artifactId,
      comment,
      {
        historical: false,
        deleted: input.deleted,
        ...(input.deleted ? {} : { publicationIdentitySource: input.comment }),
      }
    );
    await githubSyncRequestQueue.settle(claim);
  },
  async execute(claim: GitHubSyncRequest) {
    const input = inventorySchema.parse(claim.payload);
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          organization: { githubIssueSyncConfig: { enabled: true } },
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          repository: {
            removedAt: null,
            installation: { organizationId: claim.organizationId },
          },
        },
        include: { repository: { include: { installation: true } } },
      })
    );
    if (!mirror) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.IssueUnavailable,
        300
      );
      return;
    }
    const client = await acquireInstallationClient(
      mirror.repository.installation.installationId
    );
    if (client.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(claim, client.status);
      return;
    }
    const page = await readInventoryPage(client.value, mirror, input.page);
    if (page.status !== GitHubProviderResultStatus.Success) {
      await retryProviderFailure(claim, page);
      return;
    }
    const comments = z
      .array(gitHubIssueCommentPayloadSchema)
      .parse(page.value.items);
    if (
      !(await importInventoryComments(
        claim,
        input,
        mirror,
        client.value,
        comments
      ))
    ) {
      return;
    }
    if (page.value.complete) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    await withDb((db) =>
      db.gitHubSyncRequest.updateMany({
        where: claimGenerationFence(claim),
        data: {
          payload: { ...input, page: input.page + 1 },
          claimedAt: null,
          nextAttemptAt: new Date(),
        },
      })
    );
  },
};

async function readCurrentComment(
  client: Octokit,
  repository: { owner: string; name: string },
  commentId: number
) {
  try {
    const result = await client.rest.issues.getComment({
      owner: repository.owner,
      repo: repository.name,
      comment_id: commentId,
    });
    const value = gitHubIssueCommentPayloadSchema.parse(result.data);
    if (value.id !== commentId) {
      throw new Error(
        "GitHub comment read returned a different provider identity"
      );
    }
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

async function readInventoryPage(
  client: Octokit,
  mirror: Pick<GitHubIssueMirror, "number"> & {
    repository: Pick<GitHubInstallationRepository, "owner" | "name">;
  },
  startPage: number
) {
  try {
    const value = await readPullRequestIssueCommentPages(
      client,
      mirror.repository.owner,
      mirror.repository.name,
      mirror.number,
      { pageSize: 100, maxPages: 1, startPage }
    );
    return { status: GitHubProviderResultStatus.Success, value } as const;
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}

async function importInventoryComments(
  claim: GitHubSyncRequest,
  input: z.infer<typeof inventorySchema>,
  mirror: Pick<GitHubIssueMirror, "id"> & {
    repository: Pick<GitHubInstallationRepository, "owner" | "name">;
  },
  client: Octokit,
  comments: z.infer<typeof gitHubIssueCommentPayloadSchema>[]
) {
  const previous = await withDb((db) =>
    db.gitHubIssueCommentMirror.findMany({
      where: {
        organizationId: claim.organizationId,
        issueMirrorId: mirror.id,
        providerId: { in: comments.map((comment) => String(comment.id)) },
      },
      select: {
        providerId: true,
        observedAt: true,
        source: true,
        comment: { select: { deletedAt: true } },
      },
    })
  );
  const byProviderId = new Map(
    previous.map((comment) => [comment.providerId, comment])
  );
  for (const snapshot of comments) {
    const stored = byProviderId.get(String(snapshot.id));
    const observedAt = new Date(snapshot.updated_at);
    if (
      stored?.comment.deletedAt ||
      (stored?.observedAt && stored.observedAt > observedAt)
    ) {
      continue;
    }
    let comment = snapshot;
    const baseline = stored
      ? githubIssueCommentBaselineBody(stored.source)
      : undefined;
    if (
      stored?.observedAt?.getTime() === observedAt.getTime() &&
      typeof baseline === "string" &&
      baseline !== snapshot.body
    ) {
      const live = await readCurrentComment(
        client,
        mirror.repository,
        snapshot.id
      );
      if (live.status !== GitHubProviderResultStatus.Success) {
        await retryProviderFailure(claim, live);
        return false;
      }
      comment = live.value;
    }
    await githubIssueCommentImportService.import(
      claim.organizationId,
      input.artifactId,
      comment,
      { historical: input.historical }
    );
  }
  return true;
}
