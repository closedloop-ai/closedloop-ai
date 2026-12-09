import { type GitHubSyncRequest, withDb } from "@repo/database";
import { z } from "zod";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const failureSchema = z.object({
  eventKey: z.string().min(1),
  reason: z.string(),
  occurredAt: z.iso.datetime(),
  authorId: z.uuid().optional(),
  artifactId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});
export const githubSyncFailureNotificationService = {
  async execute(claim: GitHubSyncRequest) {
    const input = failureSchema.parse(claim.payload);
    try {
      const authorId = input.authorId;
      if (authorId) {
        await withDb.tx((tx) =>
          githubSyncNotificationService.publicationFailure(tx, {
            organizationId: claim.organizationId,
            authorId,
            eventKey: input.eventKey,
            occurredAt: new Date(input.occurredAt),
            ...(input.artifactId ? { artifactId: input.artifactId } : {}),
            ...(input.projectId ? { projectId: input.projectId } : {}),
            payload: { reason: input.reason, snippet: input.reason },
          })
        );
      } else {
        await githubSyncNotificationService.failure({
          organizationId: claim.organizationId,
          eventKey: input.eventKey,
          occurredAt: new Date(input.occurredAt),
          payload: { reason: input.reason, snippet: input.reason },
        });
      }
      await githubSyncRequestQueue.settle(claim);
    } catch (error) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.AdminNotificationUnavailable,
        60
      );
      throw error;
    }
  },
};
