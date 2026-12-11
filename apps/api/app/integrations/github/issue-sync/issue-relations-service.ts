import {
  GitHubIssueRelationLane,
  gitHubIssueRelationsSchema,
} from "@repo/api/src/types/github-issue-sync";
import { NotificationType } from "@repo/api/src/types/notification";
import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import { readIssueRelationsPage } from "@repo/github/issue-relations";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { claimLeaseFence } from "./claim-fence";
import { projectGitHubIssueRelations } from "./issue-relation-projection";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const requestSchema = z.object({
  historical: z.boolean().optional(),
  artifactId: z.uuid(),
  lane: z.enum(GitHubIssueRelationLane),
  after: z.string().optional(),
  isEcho: z.boolean().default(false),
  sourceComplete: z.boolean().default(false),
  projectionAfter: z.number().int().nonnegative().default(0),
  retractionAfter: z.uuid().optional(),
  nodes: z.array(z.record(z.string(), z.json())).default([]),
});

export const githubIssueRelationsService = {
  read(organizationId: string, artifactId: string) {
    return withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId,
          artifactId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
        },
        select: { relations: true },
      });
      return mirror ? gitHubIssueRelationsSchema.parse(mirror.relations) : null;
    });
  },
  async execute(claim: GitHubSyncRequest) {
    const input = requestSchema.parse(claim.payload);
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          repository: {
            removedAt: null,
            installation: {
              organizationId: claim.organizationId,
              status: GitHubInstallationStatus.ACTIVE,
            },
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
    let nodes = input.nodes;
    if (!input.sourceComplete) {
      const acquired = await acquireInstallationClient(
        mirror.repository.installation.installationId
      );
      if (acquired.status !== GitHubProviderResultStatus.Success) {
        await githubSyncRequestQueue.reschedule(claim, acquired.status);
        return;
      }
      const result = await readIssueRelationsPage(
        acquired.value,
        mirror.nodeId,
        input.lane,
        input.after
      );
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
      const rows = new Map(input.nodes.map((row) => [String(row.id), row]));
      for (const row of result.value.nodes) {
        rows.set(row.id, z.record(z.string(), z.json()).parse(row));
      }
      nodes = [...rows.values()];
      if (result.value.pageInfo.hasNextPage) {
        await withDb((db) =>
          db.gitHubSyncRequest.updateMany({
            where: claimLeaseFence(claim),
            data: {
              payload: {
                ...input,
                nodes,
                after: result.value.pageInfo.endCursor,
              },
              claimedAt: null,
              nextAttemptAt: new Date(),
            },
          })
        );
        return;
      }
    }
    await withDb.tx(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-issue-relations:${claim.organizationId}:${mirror.artifactId}`},0::bigint))`;
      const owned = await db.gitHubSyncRequest.updateMany({
        where: claimLeaseFence(claim),
        data: { updatedAt: new Date() },
      });
      if (!owned.count) {
        return;
      }
      const current = await db.gitHubIssueMirror.findFirst({
        where: { id: mirror.id, organizationId: claim.organizationId },
        select: { relations: true },
      });
      if (!current) {
        return;
      }
      const relations = gitHubIssueRelationsSchema.parse(current.relations);
      const previous = relations[input.lane];
      const projection = await projectGitHubIssueRelations(
        db,
        claim.organizationId,
        mirror.artifactId,
        mirror.nodeId,
        input.lane,
        nodes,
        {
          offset: input.projectionAfter,
          limit: 25,
          retractAfter: input.retractionAfter,
        }
      );
      if (projection.nextOffset !== undefined) {
        await db.gitHubSyncRequest.updateMany({
          where: claimLeaseFence(claim),
          data: {
            payload: {
              ...input,
              nodes,
              sourceComplete: true,
              projectionAfter: projection.nextOffset,
              ...(projection.nextRetractionAfter
                ? { retractionAfter: projection.nextRetractionAfter }
                : {}),
            },
            claimedAt: null,
            nextAttemptAt: new Date(),
          },
        });
        return;
      }
      await db.gitHubIssueMirror.updateMany({
        where: { id: mirror.id, organizationId: claim.organizationId },
        data: {
          relations: { ...relations, [input.lane]: { nodes, complete: true } },
        },
      });
      if (
        input.lane === GitHubIssueRelationLane.ClosingPullRequests &&
        previous?.complete &&
        JSON.stringify(previous.nodes) !== JSON.stringify(nodes)
      ) {
        await githubSyncNotificationService.activity(db, {
          organizationId: claim.organizationId,
          artifactId: mirror.artifactId,
          eventKey: `github-pr-links:${claim.id}`,
          type: NotificationType.PullRequestLinkChange,
          occurredAt: new Date(),
          isInitialImport: false,
          isEcho: input.isEcho,
          payload: { sourceUrl: mirror.url },
        });
      }
      await githubSyncRequestQueue.settle(claim);
    });
  },
};
