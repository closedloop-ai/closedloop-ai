import type {
  GitHubSourceAccessDecision,
  GitHubSourceAccessRequest,
} from "@repo/api/src/types/github-source-access";
import { withDb } from "@repo/database";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";

export const githubSourceAccessService = {
  async read(
    organizationId: string,
    input: GitHubSourceAccessRequest
  ): Promise<GitHubSourceAccessDecision> {
    const mirrors = await withDb((db) =>
      db.gitHubIssueMirror.findMany({
        where: {
          organizationId,
          artifactId: { in: [...new Set(input.artifactIds)] },
          artifact: { organizationId },
          OR: [
            { NOT: sourceVisibleIssueMirrorWhere(organizationId) },
            { repository: { installation: { organizationId: null } } },
          ],
        },
        select: { artifactId: true },
        orderBy: { artifactId: "asc" },
      })
    );
    return {
      restrictedArtifactIds: mirrors.map((mirror) => mirror.artifactId),
    };
  },
};
