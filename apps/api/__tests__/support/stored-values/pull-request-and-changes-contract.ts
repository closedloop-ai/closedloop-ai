import { BranchStatus } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { withDb } from "@repo/database";
import { v7 } from "uuid";
import {
  repositoryFullName,
  setArtifactStatus,
} from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { pullRequestAndChangesStoredValue } from "@/app/branches/stored-values/pull-request-and-changes";
import {
  HEAD_SHA,
  MOVED_HEAD_SHA,
  persistFileCache,
  selectedRow,
  setHeadSha,
  storedRow,
  TWO_FILES,
} from "./pull-request-and-changes.test-fixtures";
import { seedPullRequestAndChangesCases } from "./pull-request-and-changes-cases";
import { STORED_VALUE_ORACLES } from "./render-audit";
import {
  type OrganizationTracker,
  observeRepository,
} from "./repository-authority.test-fixtures";
import { arranged, type StoredValueContract } from "./stored-value-contract";
import {
  createPublicationBranch,
  createPullRequest,
  deleteRepository,
  moveInstallation,
  type PublicationWorld,
  seedPublicationWorld,
} from "./verified-publication.test-fixtures";

const RENAMED_REPOSITORY = "iss13964/renamed";
const PR_NUMBER = 13_966;
const MERGED_AT = new Date("2026-11-02T09:00:00.000Z");

export function pullRequestAndChangesContract(
  organizations: OrganizationTracker
): StoredValueContract {
  const seed = () => seedBranchAndBystander(organizations);
  return {
    value: pullRequestAndChangesStoredValue,
    oracleSql: STORED_VALUE_ORACLES[pullRequestAndChangesStoredValue.key],
    async seedFixture() {
      const { organizationId } =
        await seedPullRequestAndChangesCases(organizations);
      return organizationId;
    },
    writerKinds: [
      {
        name: "a PR is created",
        async arrange() {
          const { world, branch, bystander } = await seed();
          const pullRequestId = v7();
          return arranged(
            world,
            () => createPullRequest(world, branch.id, { id: pullRequestId }),
            [branch.id],
            {
              [branch.id]: selectedRow(pullRequestId),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "a PR merges",
        async arrange() {
          const { world, branch, bystander } = await seed();
          const pullRequestId = await createPullRequest(world, branch.id);
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.pullRequestDetail.update({
                  where: { id: pullRequestId },
                  data: {
                    prState: GitHubPRState.Merged,
                    mergedAt: MERGED_AT,
                    additions: 12,
                    deletions: 4,
                    changedFiles: 3,
                  },
                  select: { id: true },
                })
              ),
            [branch.id],
            {
              [branch.id]: storedRow({
                pullRequestId,
                associated: 1,
                observed: true,
                status: BranchStatus.Merged,
                loc: [12, 4, 3],
              }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "a PR is relinked to another Branch",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const source = await createPublicationBranch(world);
          const target = await createPublicationBranch(world, {
            branchName: source.branchName,
            fullName: `/${repositoryFullName.toUpperCase()}.git`,
          });
          const pullRequestId = await createPullRequest(world, source.id, {
            number: PR_NUMBER,
          });
          return arranged(
            world,
            () =>
              withDb.tx((tx) =>
                relinkPullRequestBranchInTransaction(tx, {
                  organizationId: world.organizationId,
                  pullRequestDetailId: pullRequestId,
                  branchArtifactId: target.id,
                  repositoryFullName,
                  pullRequestNumber: PR_NUMBER,
                })
              ),
            [source.id, target.id],
            {
              [source.id]: storedRow(),
              [target.id]: selectedRow(pullRequestId),
            }
          );
        },
      },
      {
        name: "a PR is deleted",
        async arrange() {
          const { world, branch } = await seed();
          const pullRequestId = await createPullRequest(world, branch.id);
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.pullRequestDetail.delete({
                  where: { id: pullRequestId },
                  select: { id: true },
                })
              ),
            [branch.id],
            { [branch.id]: storedRow() }
          );
        },
      },
      {
        name: "a Branch delete cascades its PR and its file cache",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createPullRequest(world, branch.id);
          await setHeadSha(branch.id, HEAD_SHA);
          await persistFileCache(world, branch.id, HEAD_SHA, TWO_FILES);
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.artifact.delete({
                  where: { id: branch.id },
                  select: { id: true },
                })
              ),
            [],
            { [bystander.id]: storedRow() }
          );
        },
      },
      {
        name: "the Branch's status becomes merged",
        async arrange() {
          const { world, branch, bystander } = await seed();
          const pullRequestId = await createPullRequest(world, branch.id, {
            facts: { title: null },
          });
          return arranged(
            world,
            () => setArtifactStatus(branch.id, GitHubPRState.Merged),
            [branch.id],
            {
              [branch.id]: storedRow({
                pullRequestId,
                associated: 1,
                status: BranchStatus.Merged,
              }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "the file cache is replaced",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await setHeadSha(branch.id, HEAD_SHA);
          return arranged(
            world,
            () => persistFileCache(world, branch.id, HEAD_SHA, TWO_FILES),
            [branch.id],
            {
              [branch.id]: storedRow({
                loc: [10, 1, 2],
                cache: [10, 1],
                rawTotal: 11,
              }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "the file cache is replaced at the same head",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await setHeadSha(branch.id, HEAD_SHA);
          await persistFileCache(world, branch.id, HEAD_SHA, TWO_FILES);
          return arranged(
            world,
            () => persistFileCache(world, branch.id, HEAD_SHA, [[3, 2]]),
            [branch.id],
            {
              [branch.id]: storedRow({
                loc: [3, 2, 1],
                cache: [3, 2],
                rawTotal: 5,
              }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "the head moves past the file cache",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await setHeadSha(branch.id, HEAD_SHA);
          await persistFileCache(world, branch.id, HEAD_SHA, TWO_FILES);
          return arranged(
            world,
            () => setHeadSha(branch.id, MOVED_HEAD_SHA),
            [branch.id],
            {
              [branch.id]: storedRow({ rawTotal: 11 }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "a sync renames the repository",
        async arrange() {
          const { world, bystander } = await seed();
          const linked = await createPublicationBranch(world, { linked: true });
          await createPullRequest(world, linked.id);
          const filed = await createPublicationBranch(world);
          await createPullRequest(world, filed.id, {
            repositoryId: world.repositoryId,
          });
          return arranged(
            world,
            () => observeRepository(world, { fullName: RENAMED_REPOSITORY }),
            [linked.id, filed.id],
            {
              [linked.id]: storedRow({ associated: 1 }),
              [filed.id]: storedRow({ associated: 1 }),
              [bystander.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "repository hard delete",
        async arrange() {
          const { world, filed, pullRequestId } =
            await seedPullRequestFiledUnderARenamedRepository(organizations);
          const linked = await createPublicationBranch(world, { linked: true });
          return arranged(
            world,
            () => deleteRepository(world.repositoryId),
            [filed.id, linked.id],
            {
              [filed.id]: selectedRow(pullRequestId),
              [linked.id]: storedRow(),
            }
          );
        },
      },
      {
        name: "the installation moves to another organization",
        async arrange() {
          const { world, filed, pullRequestId } =
            await seedPullRequestFiledUnderARenamedRepository(organizations);
          const bystander = await createPublicationBranch(world);
          const adopter = {
            ...world,
            organizationId: await organizations.create(),
          };
          const adopted = await createPublicationBranch(adopter);
          return arranged(
            world,
            () =>
              moveInstallation(world.installationId, adopter.organizationId),
            [filed.id, bystander.id, adopted.id],
            {
              [filed.id]: selectedRow(pullRequestId),
              [bystander.id]: storedRow(),
              [adopted.id]: storedRow(),
            },
            [adopter.organizationId]
          );
        },
      },
    ],
  };
}

async function seedBranchAndBystander(organizations: OrganizationTracker) {
  const world = await seedPublicationWorld(organizations);
  const branch = await createPublicationBranch(world);
  const bystander = await createPublicationBranch(world);
  return { world, branch, bystander };
}

export async function seedPullRequestFiledUnderARenamedRepository(
  organizations: OrganizationTracker
): Promise<{
  world: PublicationWorld;
  filed: { id: string; branchName: string };
  pullRequestId: string;
}> {
  const world = await seedPublicationWorld(organizations);
  await observeRepository(world, { fullName: RENAMED_REPOSITORY });
  const filed = await createPublicationBranch(world);
  const pullRequestId = await createPullRequest(world, filed.id, {
    repositoryId: world.repositoryId,
  });
  return { world, filed, pullRequestId };
}
