import { GitHubInstallationStatus, withDb } from "@repo/database";
import { repositoryAuthorityStoredValue } from "@/app/branches/stored-values/repository-authority";
import { refreshExistingPublicRepositoryAuthority } from "@/app/integrations/github/public-repositories/authority-persistence";
import { tombstoneRepositoriesAbsentFrom } from "@/app/integrations/github/service/repository-sync";
import { STORED_VALUE_ORACLES } from "./render-audit";
import {
  availableDefault,
  createObservedRepository,
  createPublicRepository,
  ELIGIBLE,
  INELIGIBLE,
  OBSERVED_REPOSITORY,
  type OrganizationTracker,
  OTHER_DEFAULT_BRANCH,
  observeRepository,
  PUBLIC_REPOSITORY,
  seedAuthorityWorld,
  settleObservedRepositoryVerified,
  walkIncompletely,
} from "./repository-authority.test-fixtures";
import { seedRepositoryAuthorityCases } from "./repository-authority-cases";
import { pullRequestPointerWriterKinds } from "./repository-authority-pointer-writers";
import {
  type ArrangedWrite,
  arranged,
  type StoredValueContract,
} from "./stored-value-contract";
import {
  createPublicationBranch,
  deleteInstallation,
  deleteRepository,
  LATER_OBSERVED_AT,
  moveInstallation,
  OTHER_PROVIDER_REPOSITORY_ID,
  type PublicationWorld,
  setInstallationStatus,
} from "./verified-publication.test-fixtures";

const OTHER_REPOSITORY = "iss13964/other";

type Branch = { id: string; branchName: string };

export function repositoryAuthorityContract(
  organizations: OrganizationTracker
): StoredValueContract {
  const pair = () => seedLinkedAndUnlinked(organizations);
  return {
    value: repositoryAuthorityStoredValue,
    oracleSql: STORED_VALUE_ORACLES[repositoryAuthorityStoredValue.key],
    async seedFixture() {
      const { organizationIds } =
        await seedRepositoryAuthorityCases(organizations);
      return organizationIds[0] ?? "";
    },
    writerKinds: [
      {
        name: "a push re-observes the repository default",
        async arrange() {
          const { world, linked, unlinked } = await pair();
          const named = await createPublicationBranch(world, {
            linked: true,
            branchName: OTHER_DEFAULT_BRANCH,
          });
          const otherRepository = await createPublicationBranch(
            {
              ...world,
              repositoryId: await observeRepository(world, {
                providerRepositoryId: OTHER_PROVIDER_REPOSITORY_ID,
                fullName: OTHER_REPOSITORY,
              }),
            },
            { linked: true, fullName: OTHER_REPOSITORY }
          );
          const elsewhere = await seedAuthorityWorld(organizations);
          const foreign = await createPublicationBranch(elsewhere, {
            linked: true,
          });
          return arranged(
            world,
            () =>
              observeRepository(world, {
                defaultBranch: OTHER_DEFAULT_BRANCH,
                observedAt: LATER_OBSERVED_AT,
              }),
            [linked.id, unlinked.id, named.id],
            {
              [linked.id]: ELIGIBLE,
              [unlinked.id]: ELIGIBLE,
              [named.id]: INELIGIBLE,
              [otherRepository.id]: ELIGIBLE,
              [foreign.id]: ELIGIBLE,
            },
            [elsewhere.organizationId]
          );
        },
      },
      {
        name: "a sync renames the repository",
        async arrange() {
          const { world, linked, unlinked } = await pair();
          const renamedTo = "iss13964/renamed";
          const newName = await createPublicationBranch(world, {
            fullName: renamedTo,
          });
          return arranged(
            world,
            () =>
              observeRepository(world, {
                fullName: renamedTo.toUpperCase(),
                observedAt: LATER_OBSERVED_AT,
              }),
            [linked.id, unlinked.id, newName.id],
            {
              [linked.id]: INELIGIBLE,
              [unlinked.id]: INELIGIBLE,
              [newName.id]: ELIGIBLE,
            }
          );
        },
      },
      {
        name: "a sync adds the repository",
        async arrange() {
          const world = await seedAuthorityWorld(organizations);
          const branch = await createPublicationBranch(world, {
            fullName: OTHER_REPOSITORY,
          });
          return arranged(
            world,
            () =>
              observeRepository(world, {
                providerRepositoryId: OTHER_PROVIDER_REPOSITORY_ID,
                fullName: OTHER_REPOSITORY,
              }),
            [branch.id],
            { [branch.id]: ELIGIBLE }
          );
        },
      },
      {
        name: "a sync tombstones the absent repository",
        async arrange() {
          const both = await pair();
          return repositoryWrite(
            both,
            () =>
              withDb.tx((tx) =>
                tombstoneRepositoriesAbsentFrom(
                  tx,
                  both.world.installationId,
                  new Set()
                )
              ),
            INELIGIBLE
          );
        },
      },
      {
        name: "an incomplete walk",
        async arrange() {
          const both = await pair();
          return repositoryWrite(
            both,
            () => walkIncompletely(both.world, LATER_OBSERVED_AT),
            INELIGIBLE
          );
        },
      },
      {
        name: "repository hard delete",
        async arrange() {
          const both = await pair();
          return repositoryWrite(
            both,
            () => deleteRepository(both.world.repositoryId),
            INELIGIBLE
          );
        },
      },
      ...[
        GitHubInstallationStatus.UNINSTALLED,
        GitHubInstallationStatus.SUSPENDED,
      ].map((status) => ({
        name: `the installation becomes ${status}`,
        async arrange() {
          const both = await pair();
          return installationWrite(
            both,
            () => setInstallationStatus(both.world.installationId, status),
            INELIGIBLE
          );
        },
      })),
      {
        name: "reconnect: the installation is active again",
        async arrange() {
          const both = await pair();
          await setInstallationStatus(
            both.world.installationId,
            GitHubInstallationStatus.SUSPENDED
          );
          return installationWrite(
            both,
            () =>
              setInstallationStatus(
                both.world.installationId,
                GitHubInstallationStatus.ACTIVE
              ),
            ELIGIBLE
          );
        },
      },
      {
        name: "installation hard delete",
        async arrange() {
          const both = await pair();
          return installationWrite(
            both,
            () => deleteInstallation(both.world.installationId),
            INELIGIBLE
          );
        },
      },
      {
        name: "the installation moving to another organization",
        async arrange() {
          const both = await pair();
          const adopter = {
            ...both.world,
            organizationId: await organizations.create(),
          };
          const adopted = await createPublicationBranch(adopter);
          const moved = installationWrite(
            both,
            () =>
              moveInstallation(
                both.world.installationId,
                adopter.organizationId
              ),
            INELIGIBLE
          );
          return {
            ...moved,
            otherOrganizationIds: [
              ...(moved.otherOrganizationIds ?? []),
              adopter.organizationId,
            ],
            marked: [...moved.marked, adopted.id],
            expected: { ...moved.expected, [adopted.id]: ELIGIBLE },
          };
        },
      },
      {
        name: "a public repository is added",
        async arrange() {
          const world = await seedAuthorityWorld(organizations);
          const branch = await createPublicationBranch(world, {
            fullName: PUBLIC_REPOSITORY.fullName,
          });
          return arranged(
            world,
            () => createPublicRepository(world, PUBLIC_REPOSITORY),
            [branch.id],
            { [branch.id]: ELIGIBLE }
          );
        },
      },
      {
        name: "a public repository re-add refreshes its default",
        async arrange() {
          const { world, branch, named } =
            await seedPublicRepositoryWorld(organizations);
          return arranged(
            world,
            () =>
              refreshExistingPublicRepositoryAuthority(
                world.organizationId,
                PUBLIC_REPOSITORY.providerRepositoryId,
                availableDefault(PUBLIC_REPOSITORY, {
                  defaultBranch: OTHER_DEFAULT_BRANCH,
                  observedAt: LATER_OBSERVED_AT,
                })
              ),
            [branch.id, named.id],
            { [branch.id]: ELIGIBLE, [named.id]: INELIGIBLE }
          );
        },
      },
      {
        name: "a public repository is removed",
        async arrange() {
          const { world, branch, named, publicRepositoryId } =
            await seedPublicRepositoryWorld(organizations);
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.publicRepository.deleteMany({
                  where: {
                    id: publicRepositoryId,
                    organizationId: world.organizationId,
                  },
                })
              ),
            [branch.id, named.id],
            { [branch.id]: INELIGIBLE, [named.id]: INELIGIBLE }
          );
        },
      },
      {
        name: "an observed repository is verified",
        async arrange() {
          const world = await seedAuthorityWorld(organizations);
          const branch = await createPublicationBranch(world, {
            fullName: OBSERVED_REPOSITORY.fullName,
          });
          const observed = await createObservedRepository(
            world,
            OBSERVED_REPOSITORY.fullName
          );
          return arranged(
            world,
            () =>
              settleObservedRepositoryVerified(observed, OBSERVED_REPOSITORY),
            [branch.id],
            { [branch.id]: ELIGIBLE }
          );
        },
      },
      ...pullRequestPointerWriterKinds(organizations),
    ],
  };
}

type LinkedAndUnlinked = {
  world: PublicationWorld;
  linked: Branch;
  unlinked: Branch;
  publicOnly: Branch;
  otherOrganization: { organizationId: string; branchId: string };
};

async function seedLinkedAndUnlinked(
  organizations: OrganizationTracker
): Promise<LinkedAndUnlinked> {
  const world = await seedAuthorityWorld(organizations);
  const linked = await createPublicationBranch(world, { linked: true });
  const unlinked = await createPublicationBranch(world);
  await createPublicRepository(world, PUBLIC_REPOSITORY);
  const publicOnly = await createPublicationBranch(world, {
    fullName: PUBLIC_REPOSITORY.fullName,
  });
  const otherWorld = await seedAuthorityWorld(organizations);
  const other = await createPublicationBranch(otherWorld, { linked: true });
  return {
    world,
    linked,
    unlinked,
    publicOnly,
    otherOrganization: {
      organizationId: otherWorld.organizationId,
      branchId: other.id,
    },
  };
}

function repositoryWrite(
  seeded: LinkedAndUnlinked,
  write: () => Promise<unknown>,
  settled: readonly [boolean]
): ArrangedWrite {
  return arranged(
    seeded.world,
    write,
    [seeded.linked.id, seeded.unlinked.id],
    {
      [seeded.linked.id]: settled,
      [seeded.unlinked.id]: settled,
      [seeded.publicOnly.id]: ELIGIBLE,
      [seeded.otherOrganization.branchId]: ELIGIBLE,
    },
    [seeded.otherOrganization.organizationId]
  );
}

function installationWrite(
  seeded: LinkedAndUnlinked,
  write: () => Promise<unknown>,
  settled: readonly [boolean]
): ArrangedWrite {
  return {
    ...repositoryWrite(seeded, write, settled),
    marked: [seeded.linked.id, seeded.unlinked.id, seeded.publicOnly.id],
  };
}

async function seedPublicRepositoryWorld(organizations: OrganizationTracker) {
  const world = await seedAuthorityWorld(organizations);
  const publicRepositoryId = await createPublicRepository(
    world,
    PUBLIC_REPOSITORY
  );
  const branch = await createPublicationBranch(world, {
    fullName: PUBLIC_REPOSITORY.fullName,
  });
  const named = await createPublicationBranch(world, {
    fullName: PUBLIC_REPOSITORY.fullName,
    branchName: OTHER_DEFAULT_BRANCH,
  });
  return { world, publicRepositoryId, branch, named };
}
