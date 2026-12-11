import { gitHubProjectIssueCandidatesPageSchema } from "@repo/api/src/types/github-project-source-items";
import { type Prisma, withDb } from "@repo/database";
import {
  sourceVisibleIssueMirrorWhere,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";

export const githubProjectIssueCandidatesService = {
  read(
    organizationId: string,
    projectId: string,
    search: string,
    after?: string
  ) {
    return withDb(async (db) => {
      const project = await db.project.findFirst({
        where: {
          id: projectId,
          organizationId,
          AND: [sourceVisibleProjectWhere(organizationId)],
          githubProjectMirror: { isNot: null },
        },
        select: { id: true },
      });
      if (!project) {
        return null;
      }
      return readGitHubIssueCandidatePage(
        db,
        organizationId,
        search,
        after,
        projectId
      );
    });
  },
};

export async function readGitHubIssueCandidatePage(
  db: Prisma.TransactionClient,
  organizationId: string,
  search: string,
  after?: string,
  projectId?: string,
  excludedArtifactId?: string
) {
  const rows = await db.gitHubIssueMirror.findMany({
    where: {
      organizationId,
      AND: [sourceVisibleIssueMirrorWhere(organizationId)],
      ...(excludedArtifactId
        ? { artifactId: { not: excludedArtifactId } }
        : {}),
      ...(search
        ? {
            artifact: {
              organizationId,
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { slug: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    },
    select: {
      id: true,
      artifactId: true,
      artifact: { select: { name: true, slug: true, status: true } },
      projects: {
        where: { organizationId, ...(projectId ? { projectId } : {}) },
        take: projectId ? 1 : 0,
        select: { id: true },
      },
    },
    orderBy: [{ artifact: { updatedAt: "desc" } }, { id: "asc" }],
    take: 26,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  });
  const hasMore = rows.length > 25;
  const page = rows.slice(0, 25);
  const nextCursor = page.at(-1)?.id;
  return gitHubProjectIssueCandidatesPageSchema.parse({
    items: page.map((row) => ({
      artifactId: row.artifactId,
      ...(row.artifact.slug ? { slug: row.artifact.slug } : {}),
      title: row.artifact.name,
      status: row.artifact.status,
      alreadyMember: Boolean(projectId) && row.projects.length > 0,
    })),
    hasMore,
    ...(hasMore ? { nextCursor } : {}),
  });
}
