import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { createCommittedTestOrganizationTracker } from "../utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

describe.skipIf(!hasDatabase)(
  "Branch product eligibility projection (real Postgres)",
  () => {
    it("uses the canonical SQL and excludes branches outside the organization", async () => {
      await committedOrganizations.run(async () => {
        const organizationId = await committedOrganizations.create();
        const otherOrganizationId = await committedOrganizations.create();
        const branchId = await seedBranch(organizationId, "feature-branch");
        const otherBranchId = await seedBranch(
          otherOrganizationId,
          "other-feature-branch"
        );

        await drainUntilQuiescent();
        const result = await branchProductEligibilityService.findByIds(
          organizationId,
          [branchId, otherBranchId]
        );

        expect(result).toEqual(
          new Map([[branchId, BranchProductEligibility.Ineligible]])
        );
      });
    });
  }
);

async function seedBranch(organizationId: string, branchName: string) {
  const branch = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: branchName,
        status: BranchStatus.Open,
        branch: {
          create: {
            organizationId,
            repositoryFullName: "example/repository",
            branchName,
          },
        },
      },
      select: { id: true },
    })
  );
  return branch.id;
}
