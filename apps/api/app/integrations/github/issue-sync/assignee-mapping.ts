import type { Prisma } from "@repo/database";

export async function resolveSourceIssueAssignee(
  db: Prisma.TransactionClient,
  organizationId: string,
  source: { id?: number; login: string }[]
) {
  if (!source.length) {
    return null;
  }
  const connections = await db.gitHubUserConnection.findMany({
    where: {
      organizationId,
      revokedAt: null,
      githubUserId: {
        in: source.flatMap((author) => (author.id ? [String(author.id)] : [])),
      },
      user: { organizationId, active: true },
    },
    select: { githubUserId: true, userId: true },
  });
  const users = new Map(
    connections.map((row) => [row.githubUserId, row.userId])
  );
  for (const author of source) {
    const userId = users.get(String(author.id));
    if (userId) {
      return userId;
    }
  }
  return null;
}
