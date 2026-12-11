import { GitHubPRState } from "@repo/api/src/types/github";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import { v7 } from "uuid";
import { repositoryFullName } from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import type { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  BranchProjectionMode,
  writeExistingBranchPullRequestProjection,
} from "@/app/branches/github-projection-writer";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { reconcilePullRequestProviderIdentityInTransaction } from "@/app/branches/pull-request-provider-identity";
import { verifiedPublicationStoredValue } from "@/app/branches/stored-values/verified-publication";
import { STORED_VALUE_ORACLES } from "./render-audit";
import {
  type ArrangedWrite,
  arranged,
  type StoredValueContract,
} from "./stored-value-contract";
import {
  availableHead,
  createOtherRepository,
  createPublicationBranch,
  createPublishedBranch,
  createPullRequest,
  DEFAULT_BRANCH,
  deleteInstallation,
  deleteRepository,
  FIRST_OBSERVED_AT,
  FORK_PROVIDER_REPOSITORY_ID,
  LATER_OBSERVED_AT,
  moveInstallation,
  OTHER_PROVIDER_REPOSITORY_ID,
  observeHead,
  type PublicationWorld,
  seedPublicationWorld,
  setInstallationStatus,
  setRepositoryRemovedAt,
  stampFirstPush,
  unavailableHead,
} from "./verified-publication.test-fixtures";

const PUBLISHED = [true] as const;
const UNPUBLISHED = [false] as const;
const PR_NUMBER = 13_964;

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export function verifiedPublicationContract(
  organizations: OrganizationTracker
): StoredValueContract {
  const fanOutWorld = () => seedFanOutWorld(organizations);
  return {
    value: verifiedPublicationStoredValue,
    oracleSql: STORED_VALUE_ORACLES[verifiedPublicationStoredValue.key],
    async seedFixture() {
      const world = await seedPublicationWorld(organizations);
      await stampFirstPush((await createPublicationBranch(world)).id);
      await stampFirstPush((await createPublicationBranch(world)).id, null);
      await createPublishedBranch(world, { linked: true });
      await createPublicationBranch(world);
      return world.organizationId;
    },
    writerKinds: [
      {
        name: "head demotion",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublishedBranch(world);
          return arranged(
            world,
            () =>
              observeHead(
                world,
                branch.pullRequestId,
                branch.branchName,
                unavailableHead("demote", LATER_OBSERVED_AT)
              ),
            [branch.id],
            { [branch.id]: UNPUBLISHED }
          );
        },
      },
      {
        name: "a same-time conflicting head observation",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublishedBranch(world);
          return arranged(
            world,
            () =>
              observeHead(
                world,
                branch.pullRequestId,
                branch.branchName,
                availableHead("conflict", FIRST_OBSERVED_AT, {
                  defaultBranch: `${DEFAULT_BRANCH}-other`,
                })
              ),
            [branch.id],
            { [branch.id]: UNPUBLISHED }
          );
        },
      },
      {
        name: "PR relink away",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const source = await createPublicationBranch(world);
          const target = await createPublicationBranch(world, {
            branchName: source.branchName,
            fullName: `/${repositoryFullName.toUpperCase()}.git`,
          });
          const pullRequest = await createPullRequest(world, source.id, {
            number: PR_NUMBER,
          });
          await observeHead(
            world,
            pullRequest,
            source.branchName,
            availableHead("grant", FIRST_OBSERVED_AT)
          );
          return arranged(
            world,
            () =>
              withDb.tx((tx) =>
                relinkPullRequestBranchInTransaction(tx, {
                  organizationId: world.organizationId,
                  pullRequestDetailId: pullRequest,
                  branchArtifactId: target.id,
                  repositoryFullName,
                  pullRequestNumber: PR_NUMBER,
                })
              ),
            [source.id, target.id],
            { [source.id]: UNPUBLISHED, [target.id]: PUBLISHED }
          );
        },
      },
      {
        name: "duplicate collapse",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const canonical = await createPublicationBranch(world);
          const duplicate = await createPublicationBranch(world);
          const githubId = `iss13964-canonical-${v7()}`;
          await createPullRequest(world, canonical.id, {
            number: PR_NUMBER,
            repositoryId: world.repositoryId,
            githubId,
          });
          const duplicatePullRequest = await createPullRequest(
            world,
            duplicate.id,
            { number: PR_NUMBER, githubId: null }
          );
          await observeHead(
            world,
            duplicatePullRequest,
            duplicate.branchName,
            availableHead("duplicate", FIRST_OBSERVED_AT)
          );
          return arranged(
            world,
            () =>
              withDb.tx((tx) =>
                reconcilePullRequestProviderIdentityInTransaction(tx, {
                  organizationId: world.organizationId,
                  repositoryId: world.repositoryId,
                  repositoryFullName,
                  githubId,
                  number: PR_NUMBER,
                })
              ),
            [canonical.id, duplicate.id],
            { [canonical.id]: UNPUBLISHED, [duplicate.id]: UNPUBLISHED }
          );
        },
      },
      {
        name: "a pushed Branch losing its push source",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublicationBranch(world);
          await stampFirstPush(branch.id);
          return arranged(
            world,
            () => stampFirstPush(branch.id, null),
            [branch.id],
            {
              [branch.id]: UNPUBLISHED,
            }
          );
        },
      },
      {
        name: "repository tombstone",
        async arrange() {
          const fanOut = await fanOutWorld();
          return repositoryWrite(
            fanOut,
            () => setRepositoryRemovedAt(fanOut.world.repositoryId, new Date()),
            UNPUBLISHED
          );
        },
      },
      {
        name: "repository hard delete",
        async arrange() {
          const fanOut = await fanOutWorld();
          await setRepositoryRemovedAt(fanOut.world.repositoryId, new Date());
          return repositoryWrite(
            fanOut,
            () => deleteRepository(fanOut.world.repositoryId),
            PUBLISHED
          );
        },
      },
      {
        name: "uninstall",
        async arrange() {
          const fanOut = await fanOutWorld();
          return installationWrite(
            fanOut,
            () =>
              setInstallationStatus(
                fanOut.world.installationId,
                GitHubInstallationStatus.UNINSTALLED
              ),
            UNPUBLISHED
          );
        },
      },
      {
        name: "suspend",
        async arrange() {
          const fanOut = await fanOutWorld();
          return installationWrite(
            fanOut,
            () =>
              setInstallationStatus(
                fanOut.world.installationId,
                GitHubInstallationStatus.SUSPENDED
              ),
            UNPUBLISHED
          );
        },
      },
      {
        name: "installation hard delete",
        async arrange() {
          const fanOut = await fanOutWorld();
          await setInstallationStatus(
            fanOut.world.installationId,
            GitHubInstallationStatus.SUSPENDED
          );
          return installationWrite(
            fanOut,
            () => deleteInstallation(fanOut.world.installationId),
            PUBLISHED
          );
        },
      },
      {
        name: "the installation moving to another organization",
        async arrange() {
          const fanOut = await fanOutWorld();
          const adopter = {
            ...fanOut.world,
            organizationId: await organizations.create(),
          };
          const adopted = await createPublishedBranch(adopter, {
            linked: true,
          });
          const moved = installationWrite(
            fanOut,
            () =>
              moveInstallation(
                fanOut.world.installationId,
                adopter.organizationId
              ),
            UNPUBLISHED
          );
          return {
            ...moved,
            otherOrganizationIds: [
              ...(moved.otherOrganizationIds ?? []),
              adopter.organizationId,
            ],
            marked: [...moved.marked, adopted.id],
            expected: { ...moved.expected, [adopted.id]: PUBLISHED },
          };
        },
      },
      {
        name: "repository_id adoption",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublishedBranch(world, {
            headProviderRepositoryId: FORK_PROVIDER_REPOSITORY_ID,
          });
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.branchDetail.update({
                  where: { artifactId: branch.id },
                  data: { repositoryId: world.repositoryId },
                  select: { artifactId: true },
                })
              ),
            [branch.id],
            { [branch.id]: UNPUBLISHED }
          );
        },
      },
      {
        name: "the head-ref guard clears a head name whose oid moved alone",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublishedBranch(world);
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.pullRequestDetail.update({
                  where: { id: branch.pullRequestId },
                  data: { headRefOid: "b".repeat(40) },
                  select: { id: true },
                })
              ),
            [branch.id],
            { [branch.id]: UNPUBLISHED }
          );
        },
      },
      {
        name: "reconnect: the repository returns",
        async arrange() {
          const fanOut = await fanOutWorld();
          await setRepositoryRemovedAt(fanOut.world.repositoryId, new Date());
          return repositoryWrite(
            fanOut,
            () => setRepositoryRemovedAt(fanOut.world.repositoryId, null),
            PUBLISHED
          );
        },
      },
      {
        name: "reconnect: the installation is active again",
        async arrange() {
          const fanOut = await fanOutWorld();
          await setInstallationStatus(
            fanOut.world.installationId,
            GitHubInstallationStatus.SUSPENDED
          );
          return installationWrite(
            fanOut,
            () =>
              setInstallationStatus(
                fanOut.world.installationId,
                GitHubInstallationStatus.ACTIVE
              ),
            PUBLISHED
          );
        },
      },
      {
        name: "the branch rename",
        async arrange() {
          const world = await seedPublicationWorld(organizations);
          const branch = await createPublicationBranch(world, { linked: true });
          const githubId = `iss13964-rename-${v7()}`;
          const pullRequest = await createPullRequest(world, branch.id, {
            number: PR_NUMBER,
            repositoryId: world.repositoryId,
            githubId,
          });
          await observeHead(
            world,
            pullRequest,
            branch.branchName,
            availableHead("grant", FIRST_OBSERVED_AT)
          );
          return arranged(
            world,
            () =>
              withDb.tx((tx) =>
                writeExistingBranchPullRequestProjection(
                  tx,
                  {
                    branchArtifactId: branch.id,
                    branchProjectionMode: BranchProjectionMode.Full,
                  },
                  {
                    organizationId: world.organizationId,
                    repositoryId: world.repositoryId,
                    repositoryFullName,
                    githubId,
                    number: PR_NUMBER,
                    title: "ISS-13964",
                    htmlUrl: `https://github.com/${repositoryFullName}/pull/${PR_NUMBER}`,
                    headBranch: `${branch.branchName}-renamed`,
                    baseBranch: DEFAULT_BRANCH,
                    prState: GitHubPRState.Open,
                    isDraft: false,
                  }
                )
              ),
            [branch.id],
            { [branch.id]: UNPUBLISHED }
          );
        },
      },
    ],
  };
}

type FanOutWorld = {
  world: PublicationWorld;
  linked: readonly string[];
  otherRepository: string;
  otherOrganization: { organizationId: string; branchId: string };
};

async function seedFanOutWorld(
  organizations: OrganizationTracker
): Promise<FanOutWorld> {
  const world = await seedPublicationWorld(organizations);
  const first = await createPublishedBranch(world, { linked: true });
  const second = await createPublishedBranch(world, { linked: true });
  const otherRepository = await createPublishedBranch(
    { ...world, repositoryId: await createOtherRepository(world) },
    { linked: true, headProviderRepositoryId: OTHER_PROVIDER_REPOSITORY_ID }
  );
  const otherWorld = await seedPublicationWorld(organizations);
  const otherOrganization = await createPublishedBranch(otherWorld, {
    linked: true,
  });
  return {
    world,
    linked: [first.id, second.id],
    otherRepository: otherRepository.id,
    otherOrganization: {
      organizationId: otherWorld.organizationId,
      branchId: otherOrganization.id,
    },
  };
}

function repositoryWrite(
  fanOut: FanOutWorld,
  write: () => Promise<unknown>,
  settled: readonly [boolean]
): ArrangedWrite {
  const [first = "", second = ""] = fanOut.linked;
  return arranged(
    fanOut.world,
    write,
    [first, second],
    {
      [first]: settled,
      [second]: settled,
      [fanOut.otherRepository]: PUBLISHED,
      [fanOut.otherOrganization.branchId]: PUBLISHED,
    },
    [fanOut.otherOrganization.organizationId]
  );
}

function installationWrite(
  fanOut: FanOutWorld,
  write: () => Promise<unknown>,
  settled: readonly [boolean]
): ArrangedWrite {
  const [first = "", second = ""] = fanOut.linked;
  return arranged(
    fanOut.world,
    write,
    [first, second, fanOut.otherRepository],
    {
      [first]: settled,
      [second]: settled,
      [fanOut.otherRepository]: settled,
      [fanOut.otherOrganization.branchId]: PUBLISHED,
    },
    [fanOut.otherOrganization.organizationId]
  );
}
