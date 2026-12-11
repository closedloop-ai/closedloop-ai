import { randomUUID } from "node:crypto";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadChildUsageByPackId } from "./plugin-child-usage";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const PACK_ID = "iss-child-prefilter-pack";

const CHILD_KEY = "reviewer";
const WILDCARD_CHILD_KEY = "web_search";

const VARIANT_INVOCATIONS = 4;
const EXACT_INVOCATIONS = 3;
const SUBSTRING_INVOCATIONS = 100;
const WILDCARD_INVOCATIONS = 200;

type Seed = {
  organizationId: string;
  variantSessionId: string;
  exactSessionId: string;
  sessionIds: string[];
};

describe.skipIf(!hasDatabase)(
  "plugin child-usage rollup over the persisted key fold",
  () => {
    let seed: Seed;

    beforeAll(async () => {
      seed = await seedPack();
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.agentComponentSessionUsage.deleteMany({
          where: { agentSessionId: { in: seed.sessionIds } },
        });
        await db.sessionDetail.deleteMany({
          where: { artifactId: { in: seed.sessionIds } },
        });
        await db.artifact.deleteMany({
          where: { organizationId: seed.organizationId },
        });
        await db.agentComponent.deleteMany({
          where: { organizationId: seed.organizationId },
        });
        await db.computeTarget.deleteMany({
          where: { organizationId: seed.organizationId },
        });
        await db.user.deleteMany({
          where: { organizationId: seed.organizationId },
        });
        await db.organization.deleteMany({
          where: { id: seed.organizationId },
        });
      });
    });

    it("counts a case/whitespace-variant usage key through the fold", async () => {
      const byPack = await withDb((db) =>
        loadChildUsageByPackId(db, [PACK_ID], seed.organizationId)
      );

      const bucket = byPack.get(PACK_ID);
      expect(bucket?.invocations).toBe(VARIANT_INVOCATIONS + EXACT_INVOCATIONS);
      expect([...(bucket?.sessionIds ?? [])].sort()).toStrictEqual(
        [seed.variantSessionId, seed.exactSessionId].sort()
      );
    });

    it("excludes a longer key that merely CONTAINS a child key", async () => {
      const byPack = await withDb((db) =>
        loadChildUsageByPackId(db, [PACK_ID], seed.organizationId)
      );

      const bucket = byPack.get(PACK_ID);
      expect(bucket?.invocations).toBeLessThan(SUBSTRING_INVOCATIONS);
      expect(bucket?.invocations).toBeLessThan(WILDCARD_INVOCATIONS);
    });
  }
);

async function seedPack(): Promise<Seed> {
  const organizationId = randomUUID();
  const userId = randomUUID();
  const computeTargetId = randomUUID();
  const variantSessionId = randomUUID();
  const exactSessionId = randomUUID();
  const noiseSessionId = randomUUID();

  await withDb(async (db) => {
    await db.organization.create({
      data: {
        id: organizationId,
        clerkId: `clerk-${organizationId}`,
        name: "Child prefilter org",
        slug: `child-prefilter-${organizationId}`,
      },
      select: { id: true },
    });
    await db.user.create({
      data: {
        id: userId,
        clerkId: `clerk-user-${userId}`,
        organizationId,
        email: `${userId}@example.com`,
      },
      select: { id: true },
    });
    await db.computeTarget.create({
      data: {
        id: computeTargetId,
        organizationId,
        userId,
        machineName: "child-prefilter",
        platform: "darwin",
      },
      select: { id: true },
    });

    for (const [kind, key] of [
      [AgentComponentKind.Plugin, PACK_ID],
      [AgentComponentKind.Skill, CHILD_KEY],
      [AgentComponentKind.Skill, WILDCARD_CHILD_KEY],
    ] as const) {
      await db.agentComponent.create({
        data: {
          organizationId,
          computeTargetId,
          componentKind: kind,
          externalComponentId: `${kind}-${key}-${organizationId}`,
          name: key,
          componentKey: key,
          packId: PACK_ID,
        },
        select: { id: true },
      });
    }

    for (const sessionId of [
      variantSessionId,
      exactSessionId,
      noiseSessionId,
    ]) {
      await db.artifact.create({
        data: {
          id: sessionId,
          organizationId,
          type: "SESSION",
          name: `session-${sessionId}`,
          status: "active",
        },
        select: { id: true },
      });
      await db.sessionDetail.create({
        data: {
          organizationId,
          artifactId: sessionId,
          computeTargetId,
          externalSessionId: `ext-${sessionId}`,
          harness: "claude",
          sessionStartedAt: new Date("2026-08-01T00:00:00Z"),
          sessionUpdatedAt: new Date("2026-08-01T00:00:00Z"),
          lastActivityAt: new Date("2026-08-01T00:00:00Z"),
        },
        select: { artifactId: true },
      });
    }

    for (const row of [
      {
        sessionId: variantSessionId,
        key: "  ReViEwEr  ",
        invocations: VARIANT_INVOCATIONS,
      },
      {
        sessionId: exactSessionId,
        key: CHILD_KEY,
        invocations: EXACT_INVOCATIONS,
      },
      {
        sessionId: noiseSessionId,
        key: `${CHILD_KEY}-extra`,
        invocations: SUBSTRING_INVOCATIONS,
      },
      {
        sessionId: noiseSessionId,
        key: "webXsearch",
        invocations: WILDCARD_INVOCATIONS,
      },
    ]) {
      await db.agentComponentSessionUsage.create({
        data: {
          agentSessionId: row.sessionId,
          componentKind: AgentComponentKind.Skill,
          componentKey: row.key,
          harness: "claude",
          invocationCount: row.invocations,
          lastInvokedAt: new Date("2026-08-02T00:00:00Z"),
        },
        select: { id: true },
      });
    }
  });

  return {
    organizationId,
    variantSessionId,
    exactSessionId,
    sessionIds: [variantSessionId, exactSessionId, noiseSessionId],
  };
}
