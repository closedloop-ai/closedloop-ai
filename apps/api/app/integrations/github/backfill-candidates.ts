import type { GitHubBundledPullRequestsObservation } from "@repo/api/src/types/github-read-model";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { GitHubReadCostRoute } from "@/lib/github/github-read-cost-log";
import { githubService } from "./service";

export const GitHubBackfillLane = {
  Installation: "installation",
} as const;
export type GitHubBackfillLane =
  (typeof GitHubBackfillLane)[keyof typeof GitHubBackfillLane];

export type GitHubBackfillCandidate = {
  lane: typeof GitHubBackfillLane.Installation;
  repositoryId: string;
  fullName: string;
  owner: string;
  name: string;
};

const BRANCH_PAGE_LIMIT = 100;
const PULL_REQUEST_PAGE_LIMIT = 100;

export async function getBackfillCandidates(
  organizationId: string
): Promise<GitHubBackfillCandidate[]> {
  const installationRepositories = await withDb((db) =>
    db.gitHubInstallationRepository.findMany({
      where: {
        removedAt: null,
        installation: {
          organizationId,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      orderBy: [
        { lastPushedAt: { sort: "desc", nulls: "last" } },
        { name: "asc" },
      ],
      select: { id: true, fullName: true, owner: true, name: true },
    })
  );
  return installationRepositories.map((repository) => ({
    lane: GitHubBackfillLane.Installation,
    repositoryId: repository.id,
    fullName: repository.fullName,
    owner: repository.owner,
    name: repository.name,
  }));
}

export type BackfillRepositoryListCounts = {
  branchCount: number;
  pullRequestCount: number;
  observations: GitHubBundledPullRequestsObservation[];
};

export function readBackfillRepositoryListCounts(input: {
  candidate: GitHubBackfillCandidate;
  organizationId: string;
}): Promise<BackfillRepositoryListCounts> {
  return readInstallationRepositoryListCounts(
    input.candidate.repositoryId,
    input.organizationId
  );
}

async function readInstallationRepositoryListCounts(
  repositoryId: string,
  organizationId: string
): Promise<BackfillRepositoryListCounts> {
  const [branches, pullRequests] = await Promise.all([
    githubService.getBranches(repositoryId, organizationId, BRANCH_PAGE_LIMIT),
    githubService.getPullRequests(
      repositoryId,
      organizationId,
      { limit: PULL_REQUEST_PAGE_LIMIT },
      GitHubReadCostRoute.Backfill
    ),
  ]);
  return {
    branchCount: branches.branches.length,
    pullRequestCount: pullRequests.pullRequests.length,
    observations: [],
  };
}
