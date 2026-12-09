import {
  BranchStatus,
  normalizeRepoFullName,
} from "@repo/api/src/types/branch";
import { ReviewDecision } from "@repo/api/src/types/branch-checks";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubReadModelSource,
} from "@repo/api/src/types/github-read-model";
import { ArtifactType, withDb } from "@repo/database";
import { describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  autoRollbackTransaction,
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { githubBackfillProjectionWriter } from "./backfill-projection-writer";
import { getBackfillTargetPullRequestNumbers } from "./backfill-target-pull-requests";

/**
 * ISS-10173: the backfill sweep's nested PR candidate scope, executed by
 * Postgres. The unit suite's database double cannot observe a nested relation
 * predicate, so both arms run here: a foreign LIVE row must stay excluded, and
 * an App-backed branch's un-adopted repo-less row must stay included. Each arm
 * catches the other's failure mode (unscoped, and `trackedRepositorySelector`).
 */
const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BRANCH_REPOSITORY = "acme/widgets";
const FOREIGN_REPOSITORY = "acme/other";
const BRANCH_NAME = "feat/iss-10173";
const OWN_PULL_NUMBER = 11;
const FOREIGN_PULL_NUMBER = 99;
const OPENED_AT = new Date("2026-08-01T10:00:00.000Z");
const MERGED_AT = new Date("2026-08-02T10:00:00.000Z");
// The seed (org, user, project, installation, branch) runs inside the rollback
// transaction; on a cold first case it nears Prisma's 5s default.
const ROLLBACK_TRANSACTION = { timeout: 20_000 };

async function seedAppBackedBranch(): Promise<{
  organizationId: string;
  artifactId: string;
  repositoryId: string;
}> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const installation = await withDb((db) =>
    db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: `install-${organizationId}`,
        accountId: `acct-${organizationId}`,
        accountLogin: "acme",
        accountType: "Organization",
        senderLogin: "sender",
        senderId: "sender-id",
        repositories: {
          create: {
            ...persistedGitHubRepositoryAuthority({
              githubRepoId: `fixture-${organizationId}`,
              fullName: BRANCH_REPOSITORY,
            }),
            owner: "acme",
            name: "widgets",
            private: false,
          },
        },
      },
      include: { repositories: true },
    })
  );
  const repositoryId = installation.repositories[0]?.id;
  if (!repositoryId) {
    throw new Error("failed to seed the App repository");
  }
  const artifactId = await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        projectId,
        type: ArtifactType.BRANCH,
        name: BRANCH_NAME,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryId,
        repositoryFullName: normalizeRepoFullName(BRANCH_REPOSITORY),
        branchName: BRANCH_NAME,
        currentPullRequestDetailId: null,
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
  return { organizationId, artifactId, repositoryId };
}

function pullRequestRow(input: {
  branchArtifactId: string;
  organizationId: string;
  repositoryId: string | null;
  repositoryFullName: string;
  number: number;
  prState: GitHubPRState;
}) {
  return {
    ...input,
    repositoryFullName: normalizeRepoFullName(input.repositoryFullName),
    title: `PR ${input.number}`,
    htmlUrl: `https://github.com/${input.repositoryFullName}/pull/${input.number}`,
    githubCreatedAt: OPENED_AT,
    mergedAt: input.prState === GitHubPRState.Merged ? MERGED_AT : null,
    fetchMechanism: GitHubFetchMechanism.Webhook,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
  };
}

describeIfDb("getBackfillTargetPullRequestNumbers candidate scope", () => {
  it("targets the branch's own PR over a foreign live PR on the same branch artifact", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, artifactId, repositoryId } =
        await seedAppBackedBranch();
      // The own PR is terminal, so an unscoped foreign LIVE row outranks it.
      await withDb((db) =>
        db.pullRequestDetail.createMany({
          data: [
            pullRequestRow({
              branchArtifactId: artifactId,
              organizationId,
              repositoryId,
              repositoryFullName: BRANCH_REPOSITORY,
              number: OWN_PULL_NUMBER,
              prState: GitHubPRState.Merged,
            }),
            pullRequestRow({
              branchArtifactId: artifactId,
              organizationId,
              repositoryId: null,
              repositoryFullName: FOREIGN_REPOSITORY,
              number: FOREIGN_PULL_NUMBER,
              prState: GitHubPRState.Open,
            }),
          ],
        })
      );

      await expect(
        getBackfillTargetPullRequestNumbers(
          organizationId,
          repositoryId,
          BRANCH_REPOSITORY
        )
      ).resolves.toEqual([OWN_PULL_NUMBER]);
    }, ROLLBACK_TRANSACTION);
  });

  it("targets an App-backed branch's own PR while that row is still un-adopted", async () => {
    await autoRollbackTransaction(async () => {
      const { organizationId, artifactId, repositoryId } =
        await seedAppBackedBranch();
      await withDb((db) =>
        db.pullRequestDetail.create({
          data: pullRequestRow({
            branchArtifactId: artifactId,
            organizationId,
            repositoryId: null,
            repositoryFullName: BRANCH_REPOSITORY,
            number: OWN_PULL_NUMBER,
            prState: GitHubPRState.Open,
          }),
        })
      );

      await expect(
        getBackfillTargetPullRequestNumbers(
          organizationId,
          repositoryId,
          BRANCH_REPOSITORY
        )
      ).resolves.toEqual([OWN_PULL_NUMBER]);
    }, ROLLBACK_TRANSACTION);
  });
});

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases compare the dry-run and write counts inside one rollback; no case asserts the write's commit boundary"
);

const UNADOPTED_GITHUB_ID = "PR_iss14848_unadopted";
const REVIEWER_LOGIN = "reviewer";
const REVIEWER_AVATAR_URL = "https://avatars.example.test/reviewer";
const REVIEW_ID = 1_484_801;
const REVIEW_SUBMITTED_AT = "2026-08-01T12:00:00.000Z";
const REVIEW_HTML_URL = `https://github.com/${BRANCH_REPOSITORY}/pull/${OWN_PULL_NUMBER}#pullrequestreview-${REVIEW_ID}`;

describeIfDb("backfill preview and write on an un-adopted target row", () => {
  // ISS-14848 review: the sweep now targets an App-backed branch's repo-less
  // row, and the approved write adopts it. A preview that missed the row
  // counted its unchanged review as new, so the approval described more work
  // than the write did.
  it("counts the same changes in the dry run as in the approved write", async () => {
    await joinAmbientTransaction(async () => {
      const { organizationId, artifactId, repositoryId } =
        await seedAppBackedBranch();
      const row = await withDb((db) =>
        db.pullRequestDetail.create({
          data: {
            ...pullRequestRow({
              branchArtifactId: artifactId,
              organizationId,
              repositoryId: null,
              repositoryFullName: BRANCH_REPOSITORY,
              number: OWN_PULL_NUMBER,
              prState: GitHubPRState.Open,
            }),
            githubId: UNADOPTED_GITHUB_ID,
          },
          select: { id: true },
        })
      );
      await withDb((db) =>
        db.gitHubPRReview.create({
          data: {
            pullRequestId: row.id,
            githubReviewId: String(REVIEW_ID),
            authorLogin: REVIEWER_LOGIN,
            authorAvatarUrl: REVIEWER_AVATAR_URL,
            state: ReviewDecision.Approved,
            body: null,
            htmlUrl: REVIEW_HTML_URL,
            submittedAt: new Date(REVIEW_SUBMITTED_AT),
          },
        })
      );
      const input = {
        organizationId,
        repository: { id: repositoryId, fullName: BRANCH_REPOSITORY },
        pullRequests: [incomingPullRequest()],
        pullRequestMetadata: [
          {
            number: OWN_PULL_NUMBER,
            issueComments: [],
            issueCommentsComplete: false,
            reviewComments: [],
            reviewCommentsComplete: false,
            reviews: [
              {
                id: REVIEW_ID,
                user: {
                  login: REVIEWER_LOGIN,
                  avatar_url: REVIEWER_AVATAR_URL,
                },
                state: ReviewDecision.Approved,
                body: null,
                submitted_at: REVIEW_SUBMITTED_AT,
                html_url: REVIEW_HTML_URL,
              },
            ],
            statusCheckRollup: null,
          },
        ],
      };

      const preview = await githubBackfillProjectionWriter.diff(input);
      const written = await githubBackfillProjectionWriter.write({
        ...input,
        credential: {
          type: GitHubFetchCredentialType.UserOAuth,
          ownerId: null,
        },
      });

      expect(preview.reviewProjectionChangeCount).toBe(0);
      expect(preview.skippedBranchCount).toBe(0);
      expect(written).toEqual(preview);
      // The write took the adoption path the preview was meant to describe.
      await expect(
        withDb((db) =>
          db.pullRequestDetail.findUnique({
            where: { id: row.id },
            select: { repositoryId: true },
          })
        )
      ).resolves.toEqual({ repositoryId });
    }, ROLLBACK_TRANSACTION);
  });
});

function incomingPullRequest() {
  return {
    githubId: UNADOPTED_GITHUB_ID,
    number: OWN_PULL_NUMBER,
    title: `PR ${OWN_PULL_NUMBER}`,
    htmlUrl: `https://github.com/${BRANCH_REPOSITORY}/pull/${OWN_PULL_NUMBER}`,
    headBranch: BRANCH_NAME,
    baseBranch: "main",
    headSha: null,
    state: GitHubPRState.Open,
    isDraft: false,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    reviewDecision: null,
    checksStatus: null,
    statusCheckRollup: null,
    openedAt: OPENED_AT.toISOString(),
    closedAt: null,
    mergedAt: null,
    mergeCommitSha: null,
    updatedAt: OPENED_AT.toISOString(),
    author: "octocat",
    source: GitHubReadModelSource.Provider,
  };
}
