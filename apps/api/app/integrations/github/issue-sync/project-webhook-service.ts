import { GitHubInstallationStatus, withDb } from "@repo/database";
import { readGitHubProjectWebhook } from "@repo/github/issue-projects";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubProjectWebhookService = {
  enqueue(raw: unknown) {
    const hint = readGitHubProjectWebhook(raw);
    if (!hint) {
      return null;
    }
    return withDb.tx(async (db) => {
      const installation = await db.gitHubInstallation.findFirst({
        where: {
          installationId: hint.installationId,
          status: GitHubInstallationStatus.ACTIVE,
          accountLogin: { equals: hint.accountLogin, mode: "insensitive" },
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
        select: { id: true, organizationId: true },
      });
      if (!installation?.organizationId) {
        return null;
      }
      const organizationId = installation.organizationId;
      await githubSyncRequestQueue.enqueueLatest(organizationId, {
        subjectKey: `project:${hint.nodeId}`,
        operationKey: `project-read:${hint.nodeId}`,
        kind: GitHubSyncWorkKind.Project,
        payload: { installationId: installation.id, projectId: hint.nodeId },
      });
      if (hint.contentNodeId) {
        const issue = await db.gitHubIssueMirror.findFirst({
          where: {
            organizationId,
            nodeId: hint.contentNodeId,
            AND: [sourceVisibleIssueMirrorWhere(organizationId)],
          },
          select: { artifactId: true, repositoryId: true },
        });
        if (issue) {
          await githubSyncRequestQueue.enqueueLatest(organizationId, {
            subjectKey: issue.repositoryId,
            operationKey: `issue-projects:${issue.artifactId}`,
            kind: GitHubSyncWorkKind.IssueProjectMembership,
            payload: { artifactId: issue.artifactId, projectMirrorIds: [] },
          });
        }
      }
      return organizationId;
    });
  },
};
