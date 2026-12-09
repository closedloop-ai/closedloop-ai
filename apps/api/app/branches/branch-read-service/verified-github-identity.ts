import type { PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import type { GitHubConnection } from "./branch-owner-projection";

export const BRANCH_IDENTITY_READ_CHUNK_SIZE = 1000;

export async function readVerifiedGitHubUserIds(
  db: Pick<PrismaClient, "gitHubUserConnection">,
  organizationId: string,
  providerIds: readonly string[]
): Promise<Map<string, string>> {
  return verifiedProviderAccountIds(
    await readGitHubIdentityConnections(
      db,
      organizationId,
      [],
      providerIds,
      true
    )
  );
}

export async function readGitHubIdentityConnections(
  db: Pick<PrismaClient, "gitHubUserConnection">,
  organizationId: string,
  userIds: readonly string[],
  providerIds: readonly string[],
  currentVerifiedOnly = false,
  ownerLogins: readonly string[] = []
): Promise<GitHubConnection[]> {
  if (currentVerifiedOnly && providerIds.length === 0) {
    return [];
  }
  const userChunks = chunksOf(userIds, BRANCH_IDENTITY_READ_CHUNK_SIZE);
  const providerChunks = chunksOf(providerIds, BRANCH_IDENTITY_READ_CHUNK_SIZE);
  const loginChunks = chunksOf(ownerLogins, BRANCH_IDENTITY_READ_CHUNK_SIZE);
  const rows: GitHubConnection[] = [];
  for (
    let index = 0;
    index <
    Math.max(1, userChunks.length, providerChunks.length, loginChunks.length);
    index++
  ) {
    const idChunk = userChunks[index] ?? [];
    const providerChunk = providerChunks[index] ?? [];
    const loginChunk = loginChunks[index] ?? [];
    rows.push(
      ...(await db.gitHubUserConnection.findMany({
        where: {
          organizationId,
          ...(currentVerifiedOnly
            ? { revokedAt: null, user: { organizationId, active: true } }
            : {}),
          ...(providerChunk.length > 0
            ? {
                user: {
                  organizationId,
                  ...(currentVerifiedOnly ? { active: true } : {}),
                },
                OR: [
                  { userId: { in: idChunk } },
                  { githubUserId: { in: providerChunk } },
                  ...(currentVerifiedOnly &&
                  providerChunk.some((id) => id.startsWith("node:"))
                    ? [
                        {
                          githubNodeId: {
                            in: providerChunk
                              .filter((id) => id.startsWith("node:"))
                              .map((id) => id.slice(5)),
                          },
                        },
                      ]
                    : []),
                ],
              }
            : branchConnectionWhere(
                organizationId,
                new Set(idChunk),
                new Set(loginChunk)
              )),
        },
        select: {
          userId: true,
          githubUserId: true,
          ...(currentVerifiedOnly ? { githubNodeId: true } : {}),
          login: true,
          avatarUrl: true,
          profileUrl: true,
        },
      }))
    );
  }
  return rows;
}

function verifiedProviderAccountIds(
  connections: readonly GitHubConnection[]
): Map<string, string> {
  const accounts = new Map<string, Set<string>>();
  for (const connection of connections) {
    const aliases = [connection.githubUserId];
    if (connection.githubNodeId) {
      aliases.push(`node:${connection.githubNodeId}`);
    }
    for (const alias of aliases) {
      const users = accounts.get(alias) ?? new Set<string>();
      users.add(connection.userId);
      accounts.set(alias, users);
    }
  }
  const resolved = new Map<string, string>();
  for (const [alias, users] of accounts) {
    const [userId] = users;
    if (users.size === 1 && userId) {
      resolved.set(alias, userId);
    }
  }
  return resolved;
}

function branchConnectionWhere(
  organizationId: string,
  userIds: ReadonlySet<string>,
  authorLogins: ReadonlySet<string>
) {
  if (authorLogins.size === 0) {
    return { organizationId, userId: { in: [...userIds] } };
  }
  return {
    organizationId,
    OR: [
      { userId: { in: [...userIds] } },
      { login: { in: [...authorLogins] } },
    ],
  };
}
