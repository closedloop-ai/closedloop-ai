import { GitHubInstallationStatus, withDb } from "@repo/database";
import { z } from "zod";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

const issueEventSchema = z.object({
  installation: z.object({ id: z.number().int().positive().safe() }),
  repository: z.object({ id: z.number().int().positive().safe() }),
  issue: z.object({
    number: z.number().int().positive().safe(),
    pull_request: z.unknown().optional(),
  }),
});

export const githubIssueSyncWebhookService = {
  async enqueueComment(raw: unknown, deliveryId: string | null) {
    const parsed = issueEventSchema
      .extend({ action: z.string(), comment: z.record(z.string(), z.json()) })
      .safeParse(raw);
    if (!parsed.success || parsed.data.issue.pull_request) {
      return null;
    }
    const organizationId = await this.enqueue(raw, deliveryId);
    if (!organizationId) {
      return null;
    }
    const repository = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          githubRepoId: String(parsed.data.repository.id),
          removedAt: null,
          installation: {
            organizationId,
            installationId: String(parsed.data.installation.id),
          },
        },
        select: { id: true },
      })
    );
    if (!repository) {
      return null;
    }
    await githubSyncRequestQueue.enqueue(organizationId, {
      subjectKey: repository.id,
      operationKey: `issue-comment:${deliveryId ?? `${repository.id}:${parsed.data.issue.number}:${JSON.stringify(parsed.data.comment)}`}`,
      kind: GitHubSyncWorkKind.CommentEvent,
      payload: {
        repositoryId: repository.id,
        issueNumber: parsed.data.issue.number,
        comment: parsed.data.comment,
        deleted: parsed.data.action === "deleted",
      },
    });
    return organizationId;
  },
  async enqueue(raw: unknown, deliveryId: string | null) {
    const parsed = issueEventSchema.safeParse(raw);
    if (!parsed.success || parsed.data.issue.pull_request) {
      return null;
    }
    const event = parsed.data;
    const repository = await withDb((db) =>
      db.gitHubInstallationRepository.findFirst({
        where: {
          githubRepoId: String(event.repository.id),
          removedAt: null,
          installation: {
            installationId: String(event.installation.id),
            status: GitHubInstallationStatus.ACTIVE,
            organization: { githubIssueSyncConfig: { enabled: true } },
          },
        },
        select: {
          id: true,
          installation: { select: { organizationId: true } },
        },
      })
    );
    if (!repository?.installation.organizationId) {
      return null;
    }
    const organizationId = repository.installation.organizationId;
    await githubSyncRequestQueue.enqueue(organizationId, {
      subjectKey: repository.id,
      operationKey: `issue:${deliveryId ?? `${repository.id}:${event.issue.number}`}`,
      kind: GitHubSyncWorkKind.Issue,
      payload: { repositoryId: repository.id, issueNumber: event.issue.number },
    });
    return organizationId;
  },
};
