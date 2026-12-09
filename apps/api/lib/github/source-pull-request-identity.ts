import type { Prisma } from "@repo/database";
import pLimit from "p-limit";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";

export function readGitHubSourcePullRequestReferences(
  tx: Pick<Prisma.TransactionClient, "pullRequestDetail">,
  organizationId: string,
  urls: readonly string[],
  requireScopedBranch = false
) {
  return readInIdChunks(
    [...new Set(urls)],
    (identities) =>
      tx.pullRequestDetail.findMany({
        where: {
          organizationId,
          htmlUrl: { in: identities },
          ...(requireScopedBranch
            ? { branchArtifact: { organizationId } }
            : {}),
        },
        select: { artifactId: true, branchArtifactId: true, htmlUrl: true },
      }),
    pLimit(1)
  );
}

export async function readGitHubSourcePullRequestCandidates(
  tx: Pick<Prisma.TransactionClient, "pullRequestDetail">,
  organizationId: string,
  repository: { id: string; fullName: string },
  cursor?: string
) {
  const rows = await tx.pullRequestDetail.findMany({
    where: {
      organizationId,
      OR: [
        { repositoryId: repository.id },
        {
          repositoryFullName: {
            equals: repository.fullName,
            mode: "insensitive",
          },
        },
      ],
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: 51,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > 50;
  const page = rows.slice(0, 50);
  return {
    rows: page,
    hasMore,
    ...(hasMore ? { nextCursor: page.at(-1)?.id } : {}),
  };
}
