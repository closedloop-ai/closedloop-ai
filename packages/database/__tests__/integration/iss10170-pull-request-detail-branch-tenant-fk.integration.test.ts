import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ArtifactType } from "../../generated/enums";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";

const TENANT_FK = "pull_request_detail_branch_artifact_tenant_fkey";
const ARTIFACT_ORG_ID_UNIQUE = "artifacts_org_id_key";

describe.skipIf(!process.env.DATABASE_URL)(
  "pull_request_detail tenant foreign key (integration)",
  () => {
    let ctx: EphemeralDbContext;
    let foreignOrganizationId: string;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
    }, 120_000);

    beforeAll(async () => {
      foreignOrganizationId = randomUUID();
      await ctx.prisma.organization.create({
        data: {
          id: foreignOrganizationId,
          clerkId: `iss10170-${foreignOrganizationId}`,
          name: "ISS-10170 foreign tenant",
          slug: `iss10170-${foreignOrganizationId}`,
        },
        select: { id: true },
      });
    }, 120_000);

    afterEach(async () => {
      if (ctx) {
        await ctx.prisma.pullRequestDetail.deleteMany({
          where: {
            organizationId: { in: [ctx.organizationId, foreignOrganizationId] },
          },
        });
        await ctx.prisma.artifact.deleteMany({
          where: {
            organizationId: { in: [ctx.organizationId, foreignOrganizationId] },
          },
        });
      }
    }, 30_000);

    afterAll(async () => {
      if (ctx) {
        await ctx.prisma.organization.deleteMany({
          where: { id: foreignOrganizationId },
        });
        await teardownEphemeralDb(ctx);
      }
    }, 120_000);

    it("REFUSES a pull request detail whose organization is not its branch artifact's", async () => {
      const branchArtifact = await createBranchArtifact(
        ctx,
        ctx.organizationId
      );

      const crossTenantWrite = ctx.prisma.pullRequestDetail.create({
        data: {
          organizationId: foreignOrganizationId,
          branchArtifactId: branchArtifact.id,
          number: 1,
        },
        select: { id: true },
      });

      await expect(crossTenantWrite).rejects.toMatchObject({
        code: "P2003",
      });
      await expect(crossTenantWrite).rejects.toThrow(TENANT_FK);

      const stored = await ctx.prisma.pullRequestDetail.findMany({
        where: { branchArtifactId: branchArtifact.id },
        select: { id: true },
      });
      expect(stored).toEqual([]);
    });

    it("ACCEPTS a pull request detail in its branch artifact's own organization", async () => {
      const branchArtifact = await createBranchArtifact(
        ctx,
        ctx.organizationId
      );

      const detail = await ctx.prisma.pullRequestDetail.create({
        data: {
          organizationId: ctx.organizationId,
          branchArtifactId: branchArtifact.id,
          number: 2,
        },
        select: { id: true, organizationId: true, branchArtifactId: true },
      });

      expect(detail.organizationId).toBe(ctx.organizationId);
      expect(detail.branchArtifactId).toBe(branchArtifact.id);
    });

    it("REFUSES moving a stored row's organization away from its branch artifact", async () => {
      const branchArtifact = await createBranchArtifact(
        ctx,
        ctx.organizationId
      );
      const detail = await ctx.prisma.pullRequestDetail.create({
        data: {
          organizationId: ctx.organizationId,
          branchArtifactId: branchArtifact.id,
          number: 3,
        },
        select: { id: true },
      });

      await expect(
        ctx.prisma.pullRequestDetail.update({
          where: { id: detail.id },
          data: { organizationId: foreignOrganizationId },
          select: { id: true },
        })
      ).rejects.toMatchObject({ code: "P2003" });

      const stored = await ctx.prisma.pullRequestDetail.findUniqueOrThrow({
        where: { id: detail.id },
        select: { organizationId: true },
      });
      expect(stored.organizationId).toBe(ctx.organizationId);
    });

    it("cascades the branch artifact's delete through the new constraint", async () => {
      const branchArtifact = await createBranchArtifact(
        ctx,
        ctx.organizationId
      );
      await ctx.prisma.pullRequestDetail.create({
        data: {
          organizationId: ctx.organizationId,
          branchArtifactId: branchArtifact.id,
          number: 4,
        },
        select: { id: true },
      });

      await ctx.prisma.artifact.delete({
        where: { id: branchArtifact.id },
        select: { id: true },
      });

      const stored = await ctx.prisma.pullRequestDetail.findMany({
        where: { branchArtifactId: branchArtifact.id },
        select: { id: true },
      });
      expect(stored).toEqual([]);
    });

    it("built the unique key the constraint references, VALID and UNIQUE", async () => {
      const rows = await ctx.prisma.$queryRawUnsafe<
        { indisunique: boolean; indisvalid: boolean }[]
      >(
        `SELECT i.indisunique, i.indisvalid
           FROM pg_index i
           JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname = $1`,
        ARTIFACT_ORG_ID_UNIQUE
      );

      expect(rows).toHaveLength(1);
      expect(rows[0].indisunique).toBe(true);
      expect(rows[0].indisvalid).toBe(true);
    });

    it("recorded the constraint as VALIDATED, not merely declared", async () => {
      const rows = await ctx.prisma.$queryRawUnsafe<
        { convalidated: boolean }[]
      >("SELECT convalidated FROM pg_constraint WHERE conname = $1", TENANT_FK);

      expect(rows).toHaveLength(1);
      expect(rows[0].convalidated).toBe(true);
    });
  }
);

function createBranchArtifact(ctx: EphemeralDbContext, organizationId: string) {
  return ctx.prisma.artifact.create({
    data: {
      organizationId,
      type: ArtifactType.BRANCH,
      name: "iss10170-branch",
      status: "active",
    },
    select: { id: true },
  });
}
