import { BranchHeadShaSource } from "@repo/api/src/types/artifact";
import { BranchActivitySource } from "@repo/api/src/types/branch-activity";
import { repositoryFullName } from "@/__tests__/support/branches/cloud-eligibility-realdb.test-helpers";
import { createTestProject } from "@/__tests__/utils/db-helpers";
import { branchService } from "@/app/branches/branch-service";
import {
  type ActivityWorld,
  ATOM_AT,
  createLinkedSession,
  hoursAfterReceipt,
  insertAtomRow,
  LATER_SESSION_AT,
  OLDER_ATOM_AT,
  persistAtom,
  SESSION_AT,
  seedActivityWorld,
  setPullRequestBranch,
} from "./last-activity.test-fixtures";
import {
  type OrganizationTracker,
  observeRepository,
} from "./repository-authority.test-fixtures";
import {
  createPublicationBranch,
  createPullRequest,
} from "./verified-publication.test-fixtures";

const UNCOMPUTED_SESSION_AT = new Date(0);

export type LastActivityCase = {
  name: string;
  branchId: string;
  lastActivityAt: Date | null;
};

export async function seedLastActivityCases(
  organizations: OrganizationTracker
): Promise<{ organizationId: string; cases: LastActivityCase[] }> {
  const world = await seedActivityWorld(organizations);
  const cases: LastActivityCase[] = [];
  const add = async (
    name: string,
    seed: (branchId: string) => Promise<Date | null>
  ) => {
    const branch = await createPublicationBranch(world);
    cases.push({
      name,
      branchId: branch.id,
      lastActivityAt: await seed(branch.id),
    });
  };

  await add("no atom and no session", async () => null);
  await add("sessions only", async (branchId) => {
    await createLinkedSession(world, [branchId], SESSION_AT);
    await createLinkedSession(world, [branchId], LATER_SESSION_AT);
    return LATER_SESSION_AT;
  });
  await add("a session whose last activity is uncomputed", async (branchId) => {
    await createLinkedSession(world, [branchId], UNCOMPUTED_SESSION_AT);
    return null;
  });
  await add("an atom newer than the sessions", async (branchId) => {
    await createLinkedSession(world, [branchId], LATER_SESSION_AT);
    await persistAtom(world, branchId, ATOM_AT);
    return ATOM_AT;
  });
  await add("an atom older than the sessions", async (branchId) => {
    await createLinkedSession(world, [branchId], LATER_SESSION_AT);
    await persistAtom(world, branchId, OLDER_ATOM_AT);
    return OLDER_ATOM_AT;
  });
  await add(
    "a Desktop PR observation newer than the session",
    async (branchId) => {
      await createLinkedSession(world, [branchId], SESSION_AT);
      await createPullRequest(world, branchId, {
        facts: { lastVerifiedAt: ATOM_AT },
      });
      return SESSION_AT;
    }
  );
  await add("an atom dated 23 hours past its receipt", async (branchId) => {
    await persistAtom(world, branchId, hoursAfterReceipt(23));
    return hoursAfterReceipt(23);
  });
  await add("an atom dated 25 hours past its receipt", async (branchId) => {
    await createLinkedSession(world, [branchId], SESSION_AT);
    await insertAtomRow(world, branchId, hoursAfterReceipt(25));
    return SESSION_AT;
  });
  await add("a push_loc atom newer than a head atom", async (branchId) => {
    await persistAtom(world, branchId, OLDER_ATOM_AT);
    await insertAtomRow(world, branchId, ATOM_AT, {
      source: BranchActivitySource.PushLoc,
    });
    return OLDER_ATOM_AT;
  });
  await add("an atom attributed to the Branch's own PR", async (branchId) => {
    const pullRequestId = await createPullRequest(world, branchId);
    await persistAtom(world, branchId, ATOM_AT, { pullRequestId });
    return ATOM_AT;
  });
  await add(
    "an atom attributed to a PR another Branch owns",
    async (branchId) => {
      const pullRequestId = await createPullRequest(world, branchId);
      await persistAtom(world, branchId, ATOM_AT, { pullRequestId });
      const owner = await createPublicationBranch(world);
      cases.push({
        name: "the PR's new owner",
        branchId: owner.id,
        lastActivityAt: null,
      });
      await setPullRequestBranch(pullRequestId, owner.id);
      return null;
    }
  );

  cases.push({
    name: "MCP-registered, then its head moves",
    branchId: await registerBranchThroughMcp(world),
    lastActivityAt: null,
  });
  return { organizationId: world.organizationId, cases };
}

async function registerBranchThroughMcp(world: ActivityWorld): Promise<string> {
  await observeRepository(world);
  const projectId = await createTestProject(
    world.organizationId,
    world.ownerId
  );
  const input = {
    organizationId: world.organizationId,
    repositoryId: world.repositoryId,
    repositoryFullName,
    branchName: "feat/iss13964-mcp-registered",
    projectId,
    headShaSource: BranchHeadShaSource.McpInput,
  };
  const created = await branchService.upsertBranchArtifact({
    ...input,
    headSha: "c".repeat(40),
  });
  const moved = await branchService.upsertBranchArtifact({
    ...input,
    headSha: "d".repeat(40),
  });
  if (!(created.ok && moved.ok)) {
    throw new Error(
      `Branch registration failed: ${JSON.stringify([created, moved])}`
    );
  }
  return created.value.id;
}
