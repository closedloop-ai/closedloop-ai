import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";

const KIND = "subagent";
const KEY = "fork-lineage-fixture";

describe.skipIf(!process.env.DATABASE_URL)(
  "agent_component_versions fork lineage (integration)",
  () => {
    let ctx: EphemeralDbContext;
    const authorId = randomUUID();

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await ctx.prisma.user.create({
        data: {
          id: authorId,
          organizationId: ctx.organizationId,
          clerkId: `fork-lineage-${authorId}`,
          email: `fork-lineage-${authorId}@example.com`,
        },
        select: { id: true },
      });
    }, 120_000);

    afterAll(async () => {
      if (ctx) {
        await ctx.prisma.agentComponentVersion.deleteMany({
          where: { organizationId: ctx.organizationId, componentKey: KEY },
        });
        await ctx.prisma.user.deleteMany({ where: { id: authorId } });
        await teardownEphemeralDb(ctx);
      }
    });

    function version(contentHash: string, extra: object = {}) {
      return ctx.prisma.agentComponentVersion.create({
        data: {
          organizationId: ctx.organizationId,
          componentKind: KIND,
          componentKey: KEY,
          contentHash,
          content: contentHash,
          ...extra,
        },
        select: { id: true },
      });
    }

    it("keeps the fork and clears forked_from when the parent revision is deleted", async () => {
      const parent = await version(`parent-${randomUUID()}`);
      const fork = await version(`fork-${randomUUID()}`, {
        source: "authored",
        forkedFromVersionId: parent.id,
      });

      await ctx.prisma.agentComponentVersion.delete({
        where: { id: parent.id },
      });

      const after = await ctx.prisma.agentComponentVersion.findUnique({
        where: { id: fork.id },
        select: { forkedFromVersionId: true },
      });
      expect(after).toEqual({ forkedFromVersionId: null });
    });

    it("keeps the fork and clears authored_by when the author is deleted", async () => {
      const fork = await version(`authored-${randomUUID()}`, {
        source: "authored",
        authoredById: authorId,
      });

      await ctx.prisma.user.delete({ where: { id: authorId } });

      const after = await ctx.prisma.agentComponentVersion.findUnique({
        where: { id: fork.id },
        select: { authoredById: true },
      });
      expect(after).toEqual({ authoredById: null });
    });
  }
);
