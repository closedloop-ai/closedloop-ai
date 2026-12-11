import { ArtifactType, GitHubInstallationStatus, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { tombstonedRepositoryWhere } from "@/app/branches/branch-canonical-pull-request";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BRANCH_REPO_FULL_NAME = "Acme/Web";
const PR_REPO_FULL_NAME = "acme/web-renamed";
const PROVIDER_REPOSITORY_ID = "repo-github-1";

const OLD_TOMBSTONE_AT = new Date("2026-01-01T00:00:00.000Z");
const NEW_TOMBSTONE_AT = new Date("2026-06-01T00:00:00.000Z");
const STAMP = new Date("2026-07-06T09:00:00.000Z");

type ReinstallSplit = {
  organizationId: string;
  branchArtifactId: string;
  oldRepositoryId: string;
  newRepositoryId: string;
  pullRequestDetailId: string;
};

const tracker = createCommittedTestOrganizationTracker();

async function seedReinstallSplit(): Promise<ReinstallSplit> {
  const organizationId = await tracker.create();
  return await withDb(async (db) => {
    const oldInstallation = await db.gitHubInstallation.create({
      data: {
        installationId: `old-inst-${organizationId}`,
        accountId: "1",
        accountLogin: "acme",
        accountType: "Organization",
        senderLogin: "octocat",
        senderId: "2",
        status: GitHubInstallationStatus.UNINSTALLED,
      },
      select: { id: true },
    });
    const newInstallation = await db.gitHubInstallation.create({
      data: {
        organizationId,
        installationId: `new-inst-${organizationId}`,
        accountId: "1",
        accountLogin: "acme",
        accountType: "Organization",
        senderLogin: "octocat",
        senderId: "2",
        status: GitHubInstallationStatus.ACTIVE,
      },
      select: { id: true },
    });
    const oldRepository = await db.gitHubInstallationRepository.create({
      data: {
        installationId: oldInstallation.id,
        name: "web",
        owner: "acme",
        private: true,
        githubRepoId: PROVIDER_REPOSITORY_ID,
        fullName: BRANCH_REPO_FULL_NAME,
        removedAt: OLD_TOMBSTONE_AT,
      },
      select: { id: true },
    });
    const newRepository = await db.gitHubInstallationRepository.create({
      data: {
        installationId: newInstallation.id,
        name: "web-renamed",
        owner: "acme",
        private: true,
        githubRepoId: PROVIDER_REPOSITORY_ID,
        fullName: PR_REPO_FULL_NAME,
        removedAt: NEW_TOMBSTONE_AT,
      },
      select: { id: true },
    });
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: "feat/iss-8901",
        status: "OPEN",
        branch: {
          create: {
            organizationId,
            repositoryId: oldRepository.id,
            repositoryFullName: BRANCH_REPO_FULL_NAME,
            branchName: "feat/iss-8901",
          },
        },
      },
      select: { id: true },
    });
    const detail = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId: artifact.id,
        repositoryId: newRepository.id,
        repositoryFullName: PR_REPO_FULL_NAME,
        number: 2294,
      },
      select: { id: true },
    });
    return {
      organizationId,
      branchArtifactId: artifact.id,
      oldRepositoryId: oldRepository.id,
      newRepositoryId: newRepository.id,
      pullRequestDetailId: detail.id,
    };
  });
}

describeIfDb("tombstoned refresh repository identity (ISS-8901)", () => {
  afterAll(async () => {
    await tracker.cleanup();
  });

  it("settles a reinstall-split PR that the surrogate-id term could not reach", async () => {
    const split = await seedReinstallSplit();

    const surrogate = await withDb((db) =>
      db.pullRequestDetail.updateMany({
        where: {
          id: split.pullRequestDetailId,
          branchArtifactId: split.branchArtifactId,
          repositoryId: split.oldRepositoryId,
          repository: { removedAt: { not: null } },
        },
        data: { lastRefreshAttemptAt: STAMP },
      })
    );
    expect(surrogate.count).toBe(0);

    const byProviderId = await withDb((db) =>
      db.pullRequestDetail.updateMany({
        where: {
          id: split.pullRequestDetailId,
          branchArtifactId: split.branchArtifactId,
          repository: tombstonedRepositoryWhere({
            fullName: BRANCH_REPO_FULL_NAME,
            githubRepoId: PROVIDER_REPOSITORY_ID,
          }),
        },
        data: { lastRefreshAttemptAt: STAMP },
      })
    );
    expect(byProviderId.count).toBe(1);

    const settled = await withDb((db) =>
      db.pullRequestDetail.findUniqueOrThrow({
        where: { id: split.pullRequestDetailId },
        select: { lastRefreshAttemptAt: true, repositoryId: true },
      })
    );
    expect(settled.lastRefreshAttemptAt).toEqual(STAMP);
    expect(settled.repositoryId).toBe(split.newRepositoryId);
  });

  it("keeps the tombstone term binding on a live sibling row", async () => {
    const split = await seedReinstallSplit();
    await withDb((db) =>
      db.gitHubInstallationRepository.update({
        where: { id: split.newRepositoryId },
        data: { removedAt: null },
        select: { id: true },
      })
    );

    const result = await withDb((db) =>
      db.pullRequestDetail.updateMany({
        where: {
          id: split.pullRequestDetailId,
          branchArtifactId: split.branchArtifactId,
          repository: tombstonedRepositoryWhere({
            fullName: BRANCH_REPO_FULL_NAME,
            githubRepoId: PROVIDER_REPOSITORY_ID,
          }),
        },
        data: { lastRefreshAttemptAt: STAMP },
      })
    );

    expect(result.count).toBe(0);
    const untouched = await withDb((db) =>
      db.pullRequestDetail.findUniqueOrThrow({
        where: { id: split.pullRequestDetailId },
        select: { lastRefreshAttemptAt: true },
      })
    );
    expect(untouched.lastRefreshAttemptAt).toBeNull();
  });

  it("does not reach the same provider repository in another organization", async () => {
    const split = await seedReinstallSplit();
    const foreign = await seedReinstallSplit();

    const scoped = await withDb((db) =>
      db.pullRequestDetail.updateMany({
        where: {
          branchArtifact: { organizationId: split.organizationId },
          repository: tombstonedRepositoryWhere({
            fullName: BRANCH_REPO_FULL_NAME,
            githubRepoId: PROVIDER_REPOSITORY_ID,
          }),
        },
        data: { lastRefreshAttemptAt: STAMP },
      })
    );
    expect(scoped.count).toBe(1);

    const foreignDetail = await withDb((db) =>
      db.pullRequestDetail.findUniqueOrThrow({
        where: { id: foreign.pullRequestDetailId },
        select: { lastRefreshAttemptAt: true },
      })
    );
    expect(foreignDetail.lastRefreshAttemptAt).toBeNull();

    await withDb((db) =>
      db.pullRequestDetail.updateMany({
        where: {
          repository: tombstonedRepositoryWhere({
            fullName: BRANCH_REPO_FULL_NAME,
            githubRepoId: PROVIDER_REPOSITORY_ID,
          }),
        },
        data: { lastRefreshAttemptAt: STAMP },
      })
    );
    const foreignAfterUnscoped = await withDb((db) =>
      db.pullRequestDetail.findUniqueOrThrow({
        where: { id: foreign.pullRequestDetailId },
        select: { lastRefreshAttemptAt: true },
      })
    );
    expect(foreignAfterUnscoped.lastRefreshAttemptAt).toEqual(STAMP);
  });
});
