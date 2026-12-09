import { withDb } from "@repo/database";
import { v7 } from "uuid";
import {
  pointBranchAtPullRequest,
  repositoryFullName,
} from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { promoteBranchCurrentPullRequest } from "@/app/branches/pull-request-current-promotion";
import { reconcilePullRequestProviderIdentityInTransaction } from "@/app/branches/pull-request-provider-identity";
import {
  createPointedPullRequest,
  ELIGIBLE,
  FORK_FULL_NAME,
  INELIGIBLE,
  type OrganizationTracker,
  seedAuthorityWorld,
} from "./repository-authority.test-fixtures";
import type { StoredValueWriterKind } from "./stored-value-contract";
import { arranged } from "./stored-value-contract";
import {
  availableHead,
  createPublicationBranch,
  createPullRequest,
  FIRST_OBSERVED_AT,
  LATER_OBSERVED_AT,
  observeHead,
  type PublicationWorld,
} from "./verified-publication.test-fixtures";

const PR_NUMBER = 13_964;

export function pullRequestPointerWriterKinds(
  organizations: OrganizationTracker
): StoredValueWriterKind[] {
  return [
    {
      name: "a head observation of a PR two Branches point at",
      async arrange() {
        const world = await seedAuthorityWorld(organizations);
        const owner = await createPublicationBranch(world, { linked: true });
        const pointer = await createPublicationBranch(world, {
          linked: true,
        });
        const pullRequest = await createPointedPullRequest(world, owner.id, {
          fullName: repositoryFullName,
        });
        await pointBranchAtPullRequest(pointer.id, pullRequest);
        return arranged(
          world,
          () =>
            observeHead(
              world,
              pullRequest,
              owner.branchName,
              availableHead(`default-${v7()}`, LATER_OBSERVED_AT, {
                defaultBranch: owner.branchName,
              })
            ),
          [owner.id, pointer.id],
          { [owner.id]: INELIGIBLE, [pointer.id]: INELIGIBLE }
        );
      },
    },
    {
      name: "current-PR promotion",
      async arrange() {
        const world = await seedAuthorityWorld(organizations);
        const branch = await createPublicationBranch(world, { linked: true });
        const pullRequest = await createForkPullRequest(world, branch.id);
        return arranged(
          world,
          () =>
            withDb.tx((tx) =>
              promoteBranchCurrentPullRequest(tx, {
                organizationId: world.organizationId,
                branchArtifactId: branch.id,
                pullRequestDetailId: pullRequest,
              })
            ),
          [branch.id],
          { [branch.id]: INELIGIBLE }
        );
      },
    },
    {
      name: "PR relink away clears the pointer",
      async arrange() {
        const world = await seedAuthorityWorld(organizations);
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
          availableHead(`default-${v7()}`, FIRST_OBSERVED_AT, {
            defaultBranch: source.branchName,
          })
        );
        await pointBranchAtPullRequest(source.id, pullRequest);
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
          { [source.id]: ELIGIBLE, [target.id]: INELIGIBLE }
        );
      },
    },
    {
      name: "duplicate collapse clears the pointer",
      async arrange() {
        const world = await seedAuthorityWorld(organizations);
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
          availableHead(`default-${v7()}`, FIRST_OBSERVED_AT, {
            defaultBranch: duplicate.branchName,
          })
        );
        await pointBranchAtPullRequest(duplicate.id, duplicatePullRequest);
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
          { [canonical.id]: ELIGIBLE, [duplicate.id]: ELIGIBLE }
        );
      },
    },
    {
      name: "a PR delete nulls another Branch's pointer",
      async arrange() {
        const { world, owner, pointer, pullRequest } =
          await seedPointerAtAnotherBranch(organizations);
        return arranged(
          world,
          () =>
            withDb((db) =>
              db.pullRequestDetail.delete({
                where: { id: pullRequest },
                select: { id: true },
              })
            ),
          [owner.id, pointer.id],
          { [owner.id]: ELIGIBLE, [pointer.id]: ELIGIBLE }
        );
      },
    },
    {
      name: "a Branch delete cascades its PR and nulls another Branch's pointer",
      async arrange() {
        const { world, owner, pointer } =
          await seedPointerAtAnotherBranch(organizations);
        return arranged(
          world,
          () =>
            withDb((db) =>
              db.artifact.delete({
                where: { id: owner.id },
                select: { id: true },
              })
            ),
          [pointer.id],
          { [pointer.id]: ELIGIBLE }
        );
      },
    },
  ];
}

async function seedPointerAtAnotherBranch(organizations: OrganizationTracker) {
  const world = await seedAuthorityWorld(organizations);
  const owner = await createPublicationBranch(world, { linked: true });
  const pointer = await createPublicationBranch(world, { linked: true });
  const pullRequest = await createForkPullRequest(world, owner.id);
  await pointBranchAtPullRequest(owner.id, pullRequest);
  await pointBranchAtPullRequest(pointer.id, pullRequest);
  return { world, owner, pointer, pullRequest };
}

async function createForkPullRequest(
  world: PublicationWorld,
  branchId: string
): Promise<string> {
  const pullRequest = await createPullRequest(world, branchId);
  await withDb((db) =>
    db.pullRequestDetail.update({
      where: { id: pullRequest },
      data: { headRepositoryFullName: FORK_FULL_NAME },
      select: { id: true },
    })
  );
  return pullRequest;
}
