import { withDb } from "@repo/database";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";
import { GitHubObservedRepositoryVerificationState } from "@/lib/github/observed-repository-store";
import {
  dueObservedRepositoryWhere,
  OBSERVED_REPOSITORY_VERIFY_BATCH,
} from "@/lib/github/observed-repository-verifier";

export const VERIFY_ORG_BATCH = 10;

export async function listVerifiedObservedRepositoryNames(
  organizationId: string
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.gitHubObservedRepository.findMany({
      where: {
        organizationId,
        verificationState: GitHubObservedRepositoryVerificationState.Verified,
        githubRepoId: { not: null },
      },
      select: { repositoryFullName: true },
    })
  );
  return rows.map((row) => row.repositoryFullName);
}

export async function selectOrgIdsWithDueObservedRepositories(
  limit: number,
  now: Date
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.gitHubObservedRepository.findMany({
      where: {
        ...dueObservedRepositoryWhere(now),
        organization: {
          githubUserConnections: {
            some: { revokedAt: null, scopes: { has: GITHUB_REPO_SCOPE } },
          },
        },
      },
      orderBy: [
        { lastVerificationAttemptAt: { sort: "asc", nulls: "first" } },
        { id: "asc" },
      ],
      take: Math.max(1, limit) * OBSERVED_REPOSITORY_VERIFY_BATCH,
      select: { organizationId: true },
    })
  );
  const organizationIds: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!seen.has(row.organizationId)) {
      seen.add(row.organizationId);
      organizationIds.push(row.organizationId);
    }
    if (organizationIds.length >= Math.max(1, limit)) {
      break;
    }
  }
  return organizationIds;
}
