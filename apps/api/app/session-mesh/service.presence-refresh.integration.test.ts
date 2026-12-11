import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { sessionMeshService } from "./service";
import { SESSION_MESH_PRESENCE_REFRESH_MS } from "./service/presence-refresh";

const organizations = createCommittedTestOrganizationTracker();
const AGENT = "claude:idle-session";
const HEARTBEAT_MS = 5000;
const LIFETIME_MS = 90_000;
const START = new Date("2026-11-13T08:00:00.000Z");

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14107 presence heartbeats that change nothing",
  () => {
    afterEach(async () => {
      vi.useRealTimers();
      await organizations.cleanup();
    });

    it("writes once for the heartbeats inside the refresh interval, and again as soon as the row is older than it", async () => {
      const world = await seed();
      const first = await beat(world);
      const inside: Awaited<ReturnType<typeof beat>>[] = [];
      for (
        let elapsed = HEARTBEAT_MS;
        elapsed <= SESSION_MESH_PRESENCE_REFRESH_MS;
        elapsed += HEARTBEAT_MS
      ) {
        vi.setSystemTime(START.getTime() + elapsed);
        inside.push(await beat(world));
      }
      vi.setSystemTime(
        START.getTime() + SESSION_MESH_PRESENCE_REFRESH_MS + HEARTBEAT_MS
      );
      const after = await beat(world);

      expect(inside.map((row) => row.updatedAt)).toEqual(
        inside.map(() => first.updatedAt)
      );
      expect(inside.at(-1)?.heartbeats).toBe(1);
      expect(after.updatedAt.getTime()).toBe(
        START.getTime() + SESSION_MESH_PRESENCE_REFRESH_MS + HEARTBEAT_MS
      );
      expect(after.heartbeats).toBe(2);
    });

    it("writes a changed presence at once, inside the interval", async () => {
      const world = await seed();
      await beat(world);
      vi.setSystemTime(START.getTime() + HEARTBEAT_MS);

      const waiting = await beat(world, { betweenTurns: true });
      vi.setSystemTime(START.getTime() + 2 * HEARTBEAT_MS);
      const moved = await beat(world, { betweenTurns: true }, "sha-2");

      expect(waiting.updatedAt.getTime()).toBe(START.getTime() + HEARTBEAT_MS);
      expect(waiting.context).toMatchObject({ betweenTurns: true });
      expect(moved.updatedAt.getTime()).toBe(
        START.getTime() + 2 * HEARTBEAT_MS
      );
      expect(moved.revision).toBe("sha-2");
    });

    it("ISS-14377 AC-1 AC-2 stores a label, writes a rename at once inside the interval, skips a heartbeat that repeats it, and clears it when the session sends none", async () => {
      const world = await seed();
      const named = await beat(world, {}, "sha-1", "before");
      vi.setSystemTime(START.getTime() + HEARTBEAT_MS);
      const renamed = await beat(world, {}, "sha-1", "after");
      vi.setSystemTime(START.getTime() + 2 * HEARTBEAT_MS);
      const repeated = await beat(world, {}, "sha-1", "after");
      vi.setSystemTime(START.getTime() + 3 * HEARTBEAT_MS);
      const cleared = await beat(world);

      expect(named.label).toBe("before");
      expect(renamed.label).toBe("after");
      expect(renamed.updatedAt.getTime()).toBe(START.getTime() + HEARTBEAT_MS);
      expect(repeated.updatedAt.getTime()).toBe(START.getTime() + HEARTBEAT_MS);
      expect(repeated.heartbeats).toBe(2);
      expect(cleared.label).toBeNull();
      expect(cleared.heartbeats).toBe(3);
    });

    it("never lets a session that keeps heartbeating get within a heartbeat of its expiry, over an hour", async () => {
      const world = await seed();
      let shortestLifeLeft = Number.POSITIVE_INFINITY;
      let last = await beat(world);
      for (
        let elapsed = HEARTBEAT_MS;
        elapsed <= 3_600_000;
        elapsed += HEARTBEAT_MS
      ) {
        vi.setSystemTime(START.getTime() + elapsed);
        last = await beat(world);
        shortestLifeLeft = Math.min(
          shortestLifeLeft,
          last.expiresAt.getTime() - (START.getTime() + elapsed)
        );
      }

      expect(shortestLifeLeft).toBeGreaterThanOrEqual(
        LIFETIME_MS - SESSION_MESH_PRESENCE_REFRESH_MS
      );
      expect(last.heartbeats).toBe(103);
    });

    it("refreshes a row another Desktop left with less life than the interval allows", async () => {
      const world = await seed();
      await beat(world);
      await withDb((db) =>
        db.sessionMeshPresence.updateMany({
          where: { organizationId: world.organizationId, agentId: AGENT },
          data: { expiresAt: new Date(START.getTime() + 20_000) },
        })
      );

      const refreshed = await beat(world);

      expect(refreshed.expiresAt.getTime()).toBe(START.getTime() + LIFETIME_MS);
    });
  }
);

type World = { organizationId: string; userId: string };

async function seed(): Promise<World> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  return { organizationId, userId: user.id };
}

async function beat(
  world: World,
  context: Record<string, unknown> = {},
  revision = "sha-1",
  label?: string
) {
  const result = await sessionMeshService.upsertPresence({
    organizationId: world.organizationId,
    userId: world.userId,
    presence: sessionMeshPresenceValidator.parse({
      agentId: AGENT,
      ...(label ? { label } : {}),
      harness: "claude",
      workspace: {
        repository: "closedloop-ai/closedloop-ai",
        revision,
        paths: ["apps/api/app/session-mesh/service.ts"],
      },
      lineage: { sessionId: "idle-session" },
      context,
    }),
  });
  if (!result.ok) {
    throw new Error("ISS-14107 presence heartbeat was refused");
  }
  return withDb(async (db) => {
    const row = await db.sessionMeshPresence.findFirstOrThrow({
      where: { organizationId: world.organizationId, agentId: AGENT },
    });
    const heartbeats = await db.sessionMeshMetricEvent.count({
      where: {
        organizationId: world.organizationId,
        agentId: AGENT,
        eventType: "presence_heartbeat",
      },
    });
    return { ...row, heartbeats };
  });
}
