import { withDb } from "@repo/database";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { readGitHubIssueCandidatePage } from "./project-issue-candidates-service";

export const githubIssueCandidatesService = {
  read(
    organizationId: string,
    artifactId: string,
    search: string,
    after?: string
  ) {
    return withDb(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          artifactId,
          organizationId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
        },
        select: { id: true },
      });
      return mirror
        ? readGitHubIssueCandidatePage(
            db,
            organizationId,
            search,
            after,
            undefined,
            artifactId
          )
        : null;
    });
  },
};
