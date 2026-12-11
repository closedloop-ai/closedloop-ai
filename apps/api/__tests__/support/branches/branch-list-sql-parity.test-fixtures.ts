import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import {
  BranchListLastActiveRange,
  BranchListPageMode,
  BranchListPullRequestPresence,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract";
import { FileChangeStatus } from "@repo/api/src/types/branch-view";
import { Priority } from "@repo/api/src/types/common";
import { GitHubPRState } from "@repo/api/src/types/github";
import { PRIORITY_UNSET_VALUE } from "@repo/api/src/types/search-query";
import { BRANCH_PUSH_METHOD_VALUES } from "@repo/api/src/types/session-artifact-link";
import { ArtifactType, withDb } from "@repo/database";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";
import type { BranchListOperationQuery } from "@/app/branches/branch-list-query";
import { seedBranchOwners } from "@/app/branches/branch-owner-seed/branch-owner-seed";

/**
 * The Branch list parity corpus and query matrix of the SQL-vs-kernel parity
 * suite (ISS-10298), which the stored-value suites also seed from.
 */

export const NOW = new Date("2026-08-20T12:00:00.000Z");
export const REPOSITORY_A = "acme/widgets";
export const REPOSITORY_B = "other-owner/widgets";

export type SeedBranch = {
  branchName: string;
  repositoryFullName?: string;
  artifactStatus?: GitHubPRState;
  pullRequest?: { state: GitHubPRState; isDraft?: boolean; merged?: boolean };
  fileChanges?: [number | null, number | null][];
  sessions?: number;
  tagNames?: string[];
  lastActiveMinutesAgo?: number | null;

  resolvesOwner?: boolean;

  lastActiveMinutesAhead?: number;

  priority?: Priority;
};

export const SEED_BRANCHES: SeedBranch[] = [
  {
    branchName: "feat/alpha",
    sessions: 2,
    resolvesOwner: true,
    lastActiveMinutesAgo: 10,
    priority: Priority.Low,
  },
  {
    branchName: "feat/Alpha",
    sessions: 1,
    resolvesOwner: true,
    lastActiveMinutesAgo: 200,
    priority: Priority.Urgent,
  },
  {
    branchName: "FEAT/alpha",
    sessions: 1,
    lastActiveMinutesAgo: 800,
    priority: Priority.High,
  },
  {
    branchName: "feat_alpha",
    sessions: 3,
    lastActiveMinutesAgo: 5000,
    priority: Priority.Medium,
  },
  { branchName: "feat-alpha", sessions: 1, lastActiveMinutesAgo: null },
  { branchName: "zeta", sessions: 1, lastActiveMinutesAhead: 60 },
  {
    branchName: "fix/merged",
    sessions: 1,
    artifactStatus: GitHubPRState.Merged,
    pullRequest: { state: GitHubPRState.Merged, merged: true },
    fileChanges: [
      [10, 5],
      [1, 2],
    ],
    lastActiveMinutesAgo: 30,
    tagNames: ["alpha-tag"],
  },
  {
    branchName: "fix/closed",
    sessions: 1,
    artifactStatus: GitHubPRState.Closed,
    pullRequest: { state: GitHubPRState.Closed },
    fileChanges: [[7, null]],
    lastActiveMinutesAgo: 120,
    tagNames: ["alpha-tag", "beta-tag"],
  },
  {
    branchName: "fix/draft",
    sessions: 1,
    pullRequest: { state: GitHubPRState.Open, isDraft: true },
    fileChanges: [[0, 0]],
    lastActiveMinutesAgo: 1500,
  },
  {
    branchName: "other/repo-branch",
    repositoryFullName: REPOSITORY_B,
    sessions: 1,
    fileChanges: [[100, 100]],
    lastActiveMinutesAgo: 60,
    tagNames: ["beta-tag"],
  },
];

export type ParityQuery = {
  name: string;
  query: Partial<BranchListOperationQuery>;
};

const SORT_KEYS = Object.values(BranchListSortKey);

export const PARITY_QUERIES: ParityQuery[] = [
  {
    name: "inclusive date window with unknown and future activity",
    query: {
      startDate: new Date(NOW.getTime() - 200 * 60_000),
      endDate: new Date(NOW.getTime() - 10 * 60_000),
    },
  },
  {
    name: "start-only date window",
    query: { startDate: new Date(NOW.getTime() - 60 * 60_000) },
  },
  {
    name: "end-only date window with cross-filtered facets",
    query: {
      endDate: new Date(NOW.getTime() - 120 * 60_000),
      repositories: [REPOSITORY_A],
      limit: 20,
      offset: 500,
    },
  },
  ...SORT_KEYS.flatMap((sortKey) =>
    [BranchListSortDirection.Asc, BranchListSortDirection.Desc].map(
      (sortDir) => ({
        name: `sort ${sortKey} ${sortDir}`,
        query: { sortKey, sortDir, limit: 25 },
      })
    )
  ),
  { name: "names filter", query: { names: ["feat/alpha", "zeta"] } },
  { name: "statuses filter", query: { statuses: [BranchStatus.Merged] } },
  {
    name: "statuses filter with no producer",
    query: { statuses: [BranchStatus.Review] },
  },
  {
    name: "pull request presence filter",
    query: { pullRequests: [BranchListPullRequestPresence.Linked] },
  },
  {
    name: "last active range filter",
    query: { lastActiveRanges: [BranchListLastActiveRange.OneDayOrMore] },
  },
  { name: "repositories filter", query: { repositories: [REPOSITORY_B] } },
  { name: "loc range filter", query: { locMin: 1, locMax: 50 } },
  {
    name: "priorities filter",
    query: { priorities: [Priority.Low, Priority.Urgent] },
  },
  {
    name: "priorities filter, unset arm alone",
    query: { priorities: [PRIORITY_UNSET_VALUE] },
  },
  {
    name: "priorities filter, a member and the unset arm",
    query: { priorities: [Priority.High, PRIORITY_UNSET_VALUE] },
  },
  {
    name: "cross filter of priority and repository",
    query: { priorities: [PRIORITY_UNSET_VALUE], repositories: [REPOSITORY_B] },
  },
  {
    name: "cross filter of status and repository",
    query: {
      statuses: [BranchStatus.Open],
      repositories: [REPOSITORY_A],
    },
  },
  { name: "empty result", query: { names: ["no-such-branch"] } },
  { name: "last partial page", query: { limit: 20, offset: 0 } },
  { name: "offset past the end", query: { limit: 20, offset: 500 } },
  { name: "second page", query: { limit: 20, offset: 20 } },
];

export function operationQueryFor(
  overrides: Partial<BranchListOperationQuery>
): BranchListOperationQuery {
  return {
    pageMode: BranchListPageMode.Server,
    limit: 25,
    offset: 0,
    evaluationNow: NOW,
    ...overrides,
  } as BranchListOperationQuery;
}

export async function seedCorpus(
  organizationId: string,
  branches: SeedBranch[]
) {
  const user = await createTestUser(organizationId);
  for (const repositoryFullName of [REPOSITORY_A, REPOSITORY_B]) {
    await seedRepositoryAuthority(organizationId, repositoryFullName);
  }
  let pullRequestNumber = 0;
  for (const branch of branches) {
    pullRequestNumber += 1;
    await seedBranch(organizationId, branch, user.id, pullRequestNumber);
  }
  await drainUntilQuiescent();
}

export async function seedRepositoryAuthority(
  organizationId: string,
  fullName: string
) {
  const [owner, name] = fullName.split("/");
  await withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}-${fullName}`,
          fullName,
        }),
        owner: owner ?? "acme",
        name: name ?? fullName,
        htmlUrl: `https://github.com/${fullName}`,
      },
      select: { id: true },
    })
  );
}

async function seedBranch(
  organizationId: string,
  input: SeedBranch,
  userId: string,
  pullRequestNumber: number
) {
  const repositoryFullName = input.repositoryFullName ?? REPOSITORY_A;
  const artifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: input.branchName,
        status: input.artifactStatus ?? BranchStatus.Open,
        priority: input.priority ?? null,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName,
        branchName: input.branchName,
        firstPushedAt: new Date(NOW.getTime() - 86_400_000),
        pushSource: BranchPushSource.Session,
        lastActivityAt: NOW,
        headSha: "sha-head",
        fileCacheHeadSha: input.fileChanges ? "sha-head" : null,
      },
      select: { artifactId: true },
    });
    if (input.pullRequest) {
      await db.pullRequestDetail.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          number: pullRequestNumber,
          prState: input.pullRequest.state,
          isDraft: input.pullRequest.isDraft ?? false,
          mergedAt: input.pullRequest.merged
            ? new Date(NOW.getTime() - 3_600_000)
            : null,
          closedAt:
            input.pullRequest.state === GitHubPRState.Closed
              ? new Date(NOW.getTime() - 3_600_000)
              : null,
          githubCreatedAt: new Date(NOW.getTime() - 86_400_000),
          lastVerifiedAt: new Date(NOW.getTime() - 1_800_000),
          repositoryFullName,
        },
        select: { id: true },
      });
    }
    if (input.fileChanges) {
      await db.branchFileChange.createMany({
        data: input.fileChanges.map(([additions, deletions], index) => ({
          branchArtifactId: artifact.id,
          headSha: "sha-head",
          path: `src/file-${index}.ts`,
          status: FileChangeStatus.Modified,
          additions,
          deletions,
        })),
      });
    }
    const occurredAt = lastActiveInstant(input);
    if (occurredAt) {
      await db.branchActivityAtom.create({
        data: {
          organizationId,
          branchArtifactId: artifact.id,
          version: BranchActivityAtomVersion.V1,
          source: BranchActivitySource.GitHead,
          sourceEventId: `event-${artifact.id}`,
          occurredAt,
          attributionKind: BranchActivityAttributionKind.Branch,
          completeness: BranchActivityEvidenceCompleteness.Complete,
        },
        select: { branchArtifactId: true },
      });
    }
    for (const tagName of input.tagNames ?? []) {
      const existingTag = await db.tag.findFirst({
        where: { organizationId, name: tagName },
        select: { id: true },
      });
      const tag =
        existingTag ??
        (await db.tag.create({
          data: {
            organization: { connect: { id: organizationId } },
            createdBy: { connect: { id: userId } },
            name: tagName,
            color: "#123456",
          },
          select: { id: true },
        }));
      await db.tagArtifact.create({
        data: { tagId: tag.id, artifactId: artifact.id },
        select: { id: true },
      });
    }
    return artifact.id;
  });
  for (let index = 0; index < (input.sessions ?? 0); index += 1) {
    const sessionArtifactId = await linkValidSessionToBranch({
      organizationId,
      branchArtifactId: artifactId,
      userId,
      label: `${input.branchName}-${index}`,
    });
    if (input.resolvesOwner) {
      await withDb((db) =>
        db.artifactLink.updateMany({
          where: { sourceId: sessionArtifactId, targetId: artifactId },
          data: {
            branchParticipationMethod: BRANCH_PUSH_METHOD_VALUES[0],
            branchParticipationObservedAt: new Date(NOW.getTime() - 86_400_000),
          },
        })
      );
    }
  }
  if (input.resolvesOwner) {
    await withDb.tx((tx) => seedBranchOwners(tx, organizationId, [artifactId]));
  }
}

function lastActiveInstant(input: SeedBranch): Date | null {
  if (input.lastActiveMinutesAhead !== undefined) {
    return new Date(NOW.getTime() + input.lastActiveMinutesAhead * 60_000);
  }
  if (input.lastActiveMinutesAgo === null) {
    return null;
  }
  return new Date(NOW.getTime() - (input.lastActiveMinutesAgo ?? 0) * 60_000);
}
