import {
  GitHubInstallationStatus,
  type GitHubSyncRequest,
  withDb,
} from "@repo/database";
import { listOwnerIssueProjectsWithProviderResult } from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { acquireInstallationClient } from "@/lib/github/installation-client";
import { claimGenerationFence, holdClaim } from "./claim-fence";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const inventorySchema = z.object({
  installationId: z.uuid(),
  after: z.string().optional(),
});
export const githubProjectInventoryService = {
  async execute(claim: GitHubSyncRequest) {
    const input = inventorySchema.parse(claim.payload);
    const installation = await withDb((db) =>
      db.gitHubInstallation.findFirst({
        where: {
          id: input.installationId,
          organizationId: claim.organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      })
    );
    if (!installation) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.InstallationUnavailable,
        300
      );
      return;
    }
    const client = await acquireInstallationClient(installation.installationId);
    if (client.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(claim, client.status);
      return;
    }
    const page = await listOwnerIssueProjectsWithProviderResult(
      client.value,
      installation.accountLogin,
      { after: input.after }
    );
    if (page.status !== GitHubProviderResultStatus.Success) {
      await githubSyncRequestQueue.reschedule(
        claim,
        page.status,
        "retryAfterSeconds" in page
          ? (page.retryAfterSeconds ?? undefined)
          : undefined
      );
      return;
    }
    if (
      page.value.login.toLowerCase() !==
        installation.accountLogin.toLowerCase() ||
      page.value.projectsV2.nodes.some(
        (project) => project.owner.id !== page.value.id
      )
    ) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProjectOwnerScopeMismatch,
        300
      );
      return;
    }
    await withDb.tx(async (db) => {
      if (!(await holdClaim(db, claim, claimGenerationFence))) {
        return;
      }
      for (const project of page.value.projectsV2.nodes) {
        await githubSyncRequestQueue.enqueue(claim.organizationId, {
          subjectKey: `project:${project.id}`,
          operationKey: `project-read:${project.id}`,
          kind: GitHubSyncWorkKind.Project,
          payload: {
            installationId: installation.id,
            projectId: project.id,
            historical: true,
          },
        });
      }
      const next = page.value.projectsV2.pageInfo;
      await db.gitHubSyncRequest.updateMany({
        where: claimGenerationFence(claim),
        data: {
          payload: {
            installationId: installation.id,
            ...(next.hasNextPage ? { after: next.endCursor } : {}),
          },
          claimedAt: null,
          nextAttemptAt: new Date(Date.now() + (next.hasNextPage ? 0 : 30_000)),
          lastError: null,
        },
      });
    });
  },
};
