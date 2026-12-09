import { withDb } from "@repo/database";
import { repositoryFullName } from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import { relinkPullRequestBranchInTransaction } from "@/app/branches/pull-request-branch-relink";
import { lastActivityStoredValue } from "@/app/branches/stored-values/last-activity";
import {
  ATOM_AT,
  createLinkedSession,
  insertAtomRow,
  LATER_SESSION_AT,
  persistAtom,
  SESSION_AT,
  seedActivityWorld,
  setPullRequestBranch,
  setSessionLastActivity,
} from "./last-activity.test-fixtures";
import { seedLastActivityCases } from "./last-activity-cases";
import { STORED_VALUE_ORACLES } from "./render-audit";
import type { OrganizationTracker } from "./repository-authority.test-fixtures";
import { arranged, type StoredValueContract } from "./stored-value-contract";
import {
  createPublicationBranch,
  createPullRequest,
} from "./verified-publication.test-fixtures";

const PR_NUMBER = 13_967;

export function lastActivityContract(
  organizations: OrganizationTracker
): StoredValueContract {
  const seed = () => seedBranchAndBystander(organizations);
  return {
    value: lastActivityStoredValue,
    oracleSql: STORED_VALUE_ORACLES[lastActivityStoredValue.key],
    async seedFixture() {
      const { organizationId } = await seedLastActivityCases(organizations);
      return organizationId;
    },
    writerKinds: [
      {
        name: "an atom is persisted",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(world, [branch.id], LATER_SESSION_AT);
          return arranged(
            world,
            () => persistAtom(world, branch.id, ATOM_AT),
            [branch.id],
            { [branch.id]: [ATOM_AT], [bystander.id]: [null] }
          );
        },
      },
      {
        name: "a PR is relinked to another Branch, moving its atoms",
        async arrange() {
          const world = await seedActivityWorld(organizations);
          const source = await createPublicationBranch(world);
          const target = await createPublicationBranch(world, {
            branchName: source.branchName,
            fullName: `/${repositoryFullName.toUpperCase()}.git`,
          });
          const pullRequestId = await createPullRequest(world, source.id, {
            number: PR_NUMBER,
          });
          await persistAtom(world, source.id, ATOM_AT, { pullRequestId });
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
            { [source.id]: [null], [target.id]: [ATOM_AT] }
          );
        },
      },
      {
        name: "a PR changes owner without its atoms moving",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(world, [branch.id], SESSION_AT);
          const pullRequestId = await createPullRequest(world, branch.id);
          await persistAtom(world, branch.id, ATOM_AT, { pullRequestId });
          return arranged(
            world,
            () => setPullRequestBranch(pullRequestId, bystander.id),
            [branch.id, bystander.id],
            { [branch.id]: [SESSION_AT], [bystander.id]: [null] }
          );
        },
      },
      {
        name: "a collapse retargets a duplicate PR's atoms to the surviving PR",
        async arrange() {
          const { world, branch, bystander } = await seed();
          const surviving = await createPullRequest(world, branch.id);
          const duplicate = await createPullRequest(world, bystander.id);
          await insertAtomRow(world, branch.id, ATOM_AT, {
            pullRequestId: duplicate,
          });
          return arranged(
            world,
            () =>
              withDb.tx(async (tx) => {
                await tx.branchActivityAtom.updateMany({
                  where: {
                    organizationId: world.organizationId,
                    pullRequestDetailId: duplicate,
                  },
                  data: { pullRequestDetailId: surviving },
                });
                await tx.pullRequestDetail.deleteMany({
                  where: { id: duplicate },
                });
              }),
            [branch.id, bystander.id],
            { [branch.id]: [ATOM_AT], [bystander.id]: [null] }
          );
        },
      },
      {
        name: "a PR delete cascades its atoms",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(world, [branch.id], SESSION_AT);
          const pullRequestId = await createPullRequest(world, branch.id);
          await persistAtom(world, branch.id, ATOM_AT, { pullRequestId });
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
            { [branch.id]: [SESSION_AT], [bystander.id]: [null] }
          );
        },
      },
      {
        name: "a Branch delete cascades its atoms and its links",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(
            world,
            [branch.id, bystander.id],
            SESSION_AT
          );
          await persistAtom(world, branch.id, ATOM_AT);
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
            { [bystander.id]: [SESSION_AT] }
          );
        },
      },
      {
        name: "a linked session's last activity advances",
        async arrange() {
          const { world, branch, bystander } = await seed();
          const other = await createPublicationBranch(world);
          const sessionId = await createLinkedSession(
            world,
            [branch.id, other.id],
            SESSION_AT
          );
          return arranged(
            world,
            () => setSessionLastActivity(sessionId, LATER_SESSION_AT),
            [branch.id, other.id],
            {
              [branch.id]: [LATER_SESSION_AT],
              [other.id]: [LATER_SESSION_AT],
              [bystander.id]: [null],
            }
          );
        },
      },
      {
        name: "a session is linked",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(world, [bystander.id], SESSION_AT);
          return arranged(
            world,
            () => createLinkedSession(world, [branch.id], LATER_SESSION_AT),
            [branch.id],
            { [branch.id]: [LATER_SESSION_AT], [bystander.id]: [SESSION_AT] }
          );
        },
      },
      {
        name: "retention deletes the latest session",
        async arrange() {
          const { world, branch, bystander } = await seed();
          await createLinkedSession(world, [branch.id], SESSION_AT);
          const latest = await createLinkedSession(
            world,
            [branch.id],
            LATER_SESSION_AT
          );
          return arranged(
            world,
            () =>
              withDb((db) =>
                db.artifact.delete({
                  where: { id: latest },
                  select: { id: true },
                })
              ),
            [branch.id],
            { [branch.id]: [SESSION_AT], [bystander.id]: [null] }
          );
        },
      },
    ],
  };
}

async function seedBranchAndBystander(organizations: OrganizationTracker) {
  const world = await seedActivityWorld(organizations);
  const branch = await createPublicationBranch(world);
  const bystander = await createPublicationBranch(world);
  return { world, branch, bystander };
}
