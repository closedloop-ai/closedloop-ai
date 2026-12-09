import { randomUUID } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import {
  type createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
  linkValidSessionToBranch,
} from "@/__tests__/utils/db-helpers";

type OrganizationTracker = ReturnType<
  typeof createCommittedTestOrganizationTracker
>;

export const OWNED_BY_A_COST = 1.5;
export const CREATED_BY_A_COST = 20;

export type OwnerCreatorFixture = {
  organizationId: string;
  personA: string;
  personC: string;
  recorder: string;
  ownedByA: string;
  createdByA: string;
};

export async function seedOwnerCreatorSplit(
  organizations: OrganizationTracker
): Promise<OwnerCreatorFixture> {
  const organizationId = await organizations.create();
  const [{ id: personA }, { id: personC }, { id: recorder }] =
    await Promise.all([
      createTestUser(organizationId, { firstName: "Ada", lastName: "A" }),
      createTestUser(organizationId, { firstName: "Cy", lastName: "C" }),
      createTestUser(organizationId, { firstName: "Bo", lastName: "B" }),
    ]);
  const branchArtifactId = await createMergedBranchArtifact(
    organizationId,
    "owned-by-a"
  );
  const ownedByA = await linkValidSessionToBranch({
    organizationId,
    userId: recorder,
    branchArtifactId,
    label: "owned-by-a",
    linkKind: SessionArtifactLinkKind.SessionPr,
    cost: { estimatedCost: OWNED_BY_A_COST },
  });
  const createdByA = await createTestSessionDetail({
    organizationId,
    userId: recorder,
    label: "created-by-a",
    cost: { estimatedCost: CREATED_BY_A_COST },
  });
  await withDb(async (db) => {
    await db.artifact.update({
      where: { id: ownedByA },
      data: { assigneeId: personA, createdById: personC },
      select: { id: true },
    });
    await db.artifact.update({
      where: { id: createdByA },
      data: { assigneeId: personC, createdById: personA },
      select: { id: true },
    });
  });
  return { organizationId, personA, personC, recorder, ownedByA, createdByA };
}

function createMergedBranchArtifact(
  organizationId: string,
  label: string
): Promise<string> {
  return withDb(async (db) => {
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Branch,
        name: `branch-${label}-${randomUUID().slice(0, 8)}`,
        status: "ACTIVE",
      },
      select: { id: true },
    });
    await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId: branch.id,
        number: 1,
        repositoryFullName: `acme/${label}`,
        prState: GitHubPRState.Merged,
        mergedAt: new Date("2026-06-10T00:00:00Z"),
        additions: 40,
        deletions: 2,
        isCurrent: true,
        lastVerifiedAt: new Date("2026-06-11T00:00:00Z"),
      },
      select: { id: true },
    });
    return branch.id;
  });
}
