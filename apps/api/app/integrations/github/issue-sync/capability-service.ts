import {
  GitHubSyncSubjectKind,
  gitHubSyncCapabilitiesSchema,
} from "@repo/api/src/types/github-issue-sync";
import { withDb } from "@repo/database";
import { GitHubAccessIntent } from "@/lib/github/github-access";
import { getGitHubClient } from "@/lib/github/github-client-resolver";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { githubIssueMetadataService } from "./issue-metadata-service";

export const githubSyncCapabilityService = {
  async read(
    organizationId: string,
    actorId: string,
    kind: GitHubSyncSubjectKind,
    id: string
  ) {
    const context = await withDb(async (db) => {
      const configuration = await db.gitHubIssueSyncConfig.findUnique({
        where: { organizationId },
      });
      if (kind === GitHubSyncSubjectKind.Issue) {
        const mirror = await db.gitHubIssueMirror.findFirst({
          where: {
            organizationId,
            artifactId: id,
            AND: [sourceVisibleIssueMirrorWhere(organizationId)],
            repository: { removedAt: null },
          },
          include: { repository: true },
        });
        return mirror
          ? {
              enabled: configuration?.enabled ?? false,
              target: {
                owner: mirror.repository.owner,
                repo: mirror.repository.name,
              },
            }
          : null;
      }
      const mirror = await db.gitHubProjectMirror.findFirst({
        where: { organizationId, projectId: id },
      });
      if (!mirror) {
        return null;
      }
      const source = mirror.source;
      const owner =
        source && typeof source === "object" && !Array.isArray(source)
          ? source.owner
          : null;
      const login =
        owner && typeof owner === "object" && !Array.isArray(owner)
          ? owner.login
          : null;
      return typeof login === "string"
        ? { enabled: configuration?.enabled ?? false, target: { owner: login } }
        : null;
    });
    if (!context) {
      return null;
    }
    const grant = await getGitHubClient({
      organizationId,
      userId: actorId,
      target: context.target,
      intent: GitHubAccessIntent.WriteAsUser,
    });
    const available = grant.ok && context.enabled;
    const reason = grant.ok ? "sync_disabled" : grant.error.reason;
    const action = available ? { canQueue: true } : { canQueue: false, reason };
    const metadataActions =
      kind === GitHubSyncSubjectKind.Issue && available
        ? await githubIssueMetadataService.readCapabilities(
            organizationId,
            actorId,
            id
          )
        : null;
    return gitHubSyncCapabilitiesSchema.parse({
      kind,
      id,
      enabled: context.enabled,
      userGrant: grant.ok
        ? { available: true }
        : { available: false, reason: grant.error.reason },
      actions:
        kind === GitHubSyncSubjectKind.Issue
          ? {
              ...metadataActions,
              updateIssue: action,
              publishComment: action,
              attachPullRequest: action,
              resolveConflict: action,
            }
          : {
              updateProject: action,
              updateMembership: action,
              updateFields: action,
              resolveConflict: action,
            },
    });
  },
};
