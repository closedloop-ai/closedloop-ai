import { GitHubInstallationStatus } from "@repo/database";
import { v7 } from "uuid";
import {
  pointBranchAtPullRequest,
  providerRepositoryId,
  repositoryFullName,
} from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import {
  createObservedRepository,
  createPointedPullRequest,
  createPublicRepository,
  FORK_FULL_NAME,
  OBSERVED_REPOSITORY,
  type OrganizationTracker,
  OTHER_DEFAULT_BRANCH,
  observeRepository,
  seedAuthorityWorld,
  settleObservedRepositoryVerified,
  walkIncompletely,
} from "./repository-authority.test-fixtures";
import {
  availableHead,
  createPublicationBranch,
  createPullRequest,
  DEFAULT_BRANCH,
  FIRST_OBSERVED_AT,
  FORK_PROVIDER_REPOSITORY_ID,
  LATER_OBSERVED_AT,
  observeHead,
  type PublicationWorld,
  seedPublicationWorld,
  setInstallationStatus,
  setRepositoryRemovedAt,
} from "./verified-publication.test-fixtures";

type Branch = { id: string; branchName: string };

export type RepositoryAuthorityCase = {
  name: string;
  branchId: string;
  eligible: boolean;
};

export async function seedRepositoryAuthorityCases(
  organizations: OrganizationTracker
): Promise<{ organizationIds: string[]; cases: RepositoryAuthorityCase[] }> {
  const world = await seedAuthorityWorld(organizations);
  const cases: RepositoryAuthorityCase[] = [];
  const add = (name: string, branch: Branch, eligible: boolean) =>
    cases.push({ name, branchId: branch.id, eligible });
  const linked = (branchName?: string) =>
    createPublicationBranch(world, { linked: true, branchName });
  const linkedTo = (repositoryId: string, fullName: string) =>
    createPublicationBranch(
      { ...world, repositoryId },
      { linked: true, fullName }
    );

  add("repository authority and no PR", await linked(), true);
  add("the repository's default branch", await linked(DEFAULT_BRANCH), false);

  const ownHead = await linked();
  const ownHeadPullRequest = await createPointedPullRequest(world, ownHead.id, {
    fullName: repositoryFullName,
    providerRepositoryId,
  });
  add("its own head id with no group", ownHead, true);
  const otherHead = await linked();
  await createPointedPullRequest(world, otherHead.id, {
    providerRepositoryId: FORK_PROVIDER_REPOSITORY_ID,
  });
  add("another repository's head id with no group", otherHead, false);
  const fork = await linked();
  await createPointedPullRequest(world, fork.id, { fullName: FORK_FULL_NAME });
  add("a fork head", fork, false);

  const disagreeing = await linked(OTHER_DEFAULT_BRANCH);
  await pointAtObservedHead(world, disagreeing, OTHER_DEFAULT_BRANCH);
  add("a newer, disagreeing PR group", disagreeing, false);

  const pointsAway = await linked();
  await pointBranchAtPullRequest(pointsAway.id, ownHeadPullRequest);
  add("a pointer at another Branch's PR", pointsAway, false);

  const twoIds = "iss13964/two-ids";
  await createPublicRepository(world, {
    providerRepositoryId: "1396412",
    fullName: twoIds,
  });
  await settleObservedRepositoryVerified(
    await createObservedRepository(world, twoIds),
    { providerRepositoryId: "1396413", fullName: twoIds },
    { observedAt: LATER_OBSERVED_AT }
  );
  add(
    "unlinked, two provider ids",
    await createPublicationBranch(world, { fullName: twoIds }),
    false
  );

  const renamed = await observeRepository(world, {
    providerRepositoryId: "1396414",
    fullName: "iss13964/renamed-to",
  });
  add(
    "a linked row renamed",
    await linkedTo(renamed, "iss13964/renamed-from"),
    false
  );
  const removedName = "iss13964/removed";
  const removed = await observeRepository(world, {
    providerRepositoryId: "1396415",
    fullName: removedName,
  });
  await setRepositoryRemovedAt(removed, new Date());
  add("a linked row removed", await linkedTo(removed, removedName), false);

  const shared = "iss13964/shared";
  for (const id of ["1396416", "1396417"]) {
    await observeRepository(world, {
      providerRepositoryId: id,
      fullName: shared,
    });
  }
  add(
    "two active rows sharing a name",
    await createPublicationBranch(world, { fullName: shared }),
    false
  );

  await settleObservedRepositoryVerified(
    await createObservedRepository(world, OBSERVED_REPOSITORY.fullName),
    OBSERVED_REPOSITORY
  );
  add(
    "a frozen observed default",
    await createPublicationBranch(world, {
      fullName: OBSERVED_REPOSITORY.fullName,
    }),
    true
  );

  const pullRequestOnly = await seedPublicationWorld(organizations);
  const onlyPullRequest = await createPublicationBranch(pullRequestOnly, {
    linked: true,
  });
  await pointAtObservedHead(pullRequestOnly, onlyPullRequest, DEFAULT_BRANCH);
  add("the PR arm only", onlyPullRequest, true);
  add(
    "no authority at all",
    await createPublicationBranch(pullRequestOnly, { linked: true }),
    false
  );

  const walked = await seedAuthorityWorld(organizations);
  const stale = await createPublicationBranch(walked, { linked: true });
  await walkIncompletely(walked, LATER_OBSERVED_AT);
  add("an incomplete walk", stale, false);

  const inactive: string[] = [];
  for (const status of [
    GitHubInstallationStatus.SUSPENDED,
    GitHubInstallationStatus.UNINSTALLED,
  ]) {
    const other = await seedAuthorityWorld(organizations);
    const branch = await createPublicationBranch(other, { linked: true });
    await setInstallationStatus(other.installationId, status);
    add(`a linked row under a ${status} installation`, branch, false);
    inactive.push(other.organizationId);
  }

  return {
    organizationIds: [
      world.organizationId,
      pullRequestOnly.organizationId,
      walked.organizationId,
      ...inactive,
    ],
    cases,
  };
}

async function pointAtObservedHead(
  world: PublicationWorld,
  branch: Branch,
  defaultBranch: string
): Promise<void> {
  const pullRequest = await createPullRequest(world, branch.id);
  await observeHead(
    world,
    pullRequest,
    branch.branchName,
    availableHead(`head-${v7()}`, FIRST_OBSERVED_AT, { defaultBranch })
  );
  await pointBranchAtPullRequest(branch.id, pullRequest);
}
