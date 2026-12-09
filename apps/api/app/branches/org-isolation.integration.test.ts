import { BranchTagAvailability } from "@repo/api/src/types/branch";
import { TagColor } from "@repo/api/src/types/tag";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  seedTwoOrgFixture,
  type TwoOrgFixture,
} from "@/__tests__/utils/two-org-fixture";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { branchReadService } from "@/app/branches/branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const LIST_QUERY = { limit: 50, offset: 0 } as const;
const committedOrganizations = createCommittedTestOrganizationTracker();

afterEach(() => committedOrganizations.cleanup());

describeIfDb("org-scope read isolation across two tenants (FEA-2734)", () => {
  it("lists only the caller org's branch even when the other org's branch is identically named", async () => {
    await committedOrganizations.run(async () => {
      const { orgA, orgB } = await seedCommittedTwoOrgFixture();

      await drainUntilQuiescent();
      const listA = await branchReadService.listBranches(
        orgA.organizationId,
        LIST_QUERY
      );
      const idsA = listA.items.map((item) => item.id);
      expect(idsA).toEqual([orgA.branchArtifactId]);
      expect(idsA).not.toContain(orgB.branchArtifactId);
      expect(listA.total).toBe(1);
    });
  });

  it("returns null for a branch-detail deep link carrying the other org's id", async () => {
    await committedOrganizations.run(async () => {
      const { orgA, orgB } = await seedCommittedTwoOrgFixture();

      await drainUntilQuiescent();
      await expect(
        branchReadService.getBranchDetail(
          orgA.organizationId,
          orgB.branchArtifactId
        )
      ).resolves.toBeNull();
      const own = await branchReadService.getBranchDetail(
        orgA.organizationId,
        orgA.branchArtifactId
      );
      expect(own?.id).toBe(orgA.branchArtifactId);
    });
  });

  it("projects only organization-owned generic tags through real list and detail reads", async () => {
    await committedOrganizations.run(async () => {
      const { orgA, orgB } = await seedCommittedTwoOrgFixture();
      const ownedTag = await withDb((db) =>
        db.tag.create({
          data: {
            organizationId: orgA.organizationId,
            createdById: orgA.userId,
            name: "backend",
            color: TagColor.Blue,
          },
          select: { id: true },
        })
      );
      const foreignTag = await withDb((db) =>
        db.tag.create({
          data: {
            organizationId: orgB.organizationId,
            createdById: orgB.userId,
            name: "foreign",
            color: TagColor.Red,
          },
          select: { id: true },
        })
      );
      await withDb((db) =>
        db.tagArtifact.createMany({
          data: [
            { tagId: ownedTag.id, artifactId: orgA.branchArtifactId },
            { tagId: foreignTag.id, artifactId: orgA.branchArtifactId },
          ],
        })
      );

      const tagPermissions = { canApply: true, canRemove: false };
      await drainUntilQuiescent();
      const list = await branchReadService.listBranches(
        orgA.organizationId,
        LIST_QUERY,
        tagPermissions
      );
      const detail = await branchReadService.getBranchDetail(
        orgA.organizationId,
        orgA.branchArtifactId,
        tagPermissions
      );
      const expectedProjection = {
        artifactId: orgA.branchArtifactId,
        tagAvailability: BranchTagAvailability.Available,
        tagPermissions,
        tags: [{ id: ownedTag.id, name: "backend", color: TagColor.Blue }],
      };

      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject(expectedProjection);
      expect(detail).toMatchObject(expectedProjection);
    });
  });

  it("counts only the caller org's branches in the usage aggregate", async () => {
    await committedOrganizations.run(async () => {
      const { orgA } = await seedCommittedTwoOrgFixture();

      await drainUntilQuiescent();
      const usageA = await branchReadService.getBranchUsage(
        orgA.organizationId,
        LIST_QUERY
      );
      expect(usageA.totalBranches).toBe(1);
    });
  });

  it("returns null for a session deep link carrying the other org's id", async () => {
    await committedOrganizations.run(async () => {
      const { orgA, orgB } = await seedCommittedTwoOrgFixture();

      await expect(
        agentSessionsService.findSessionDetail({
          id: orgB.sessionArtifactId,
          organizationId: orgA.organizationId,
        })
      ).resolves.toBeNull();
      const own = await agentSessionsService.findSessionDetail({
        id: orgA.sessionArtifactId,
        organizationId: orgA.organizationId,
      });
      expect(own?.id).toBe(orgA.sessionArtifactId);
    });
  });
});

async function seedCommittedTwoOrgFixture(): Promise<TwoOrgFixture> {
  const fixture = await seedTwoOrgFixture();
  committedOrganizations.track(fixture.orgA.organizationId);
  committedOrganizations.track(fixture.orgB.organizationId);
  return fixture;
}
