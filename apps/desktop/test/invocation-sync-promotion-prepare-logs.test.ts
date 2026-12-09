import { rm } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  buildAgentComponentInvocationSyncSourceKey,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { prepareInvocationSyncTarget } from "../src/main/database/invocation-sync-promotion.js";
import {
  type Db,
  makeInvocationSyncDir,
  openDb,
  SKILL_CONTENT_V1,
  skillSession,
} from "./helpers/invocation-sync-fixtures.js";

const PURGE_LOG =
  "invocation sync maintenance (ISS-12165): purged derived sync state for 1 absent local parent(s)";

describe("prepareInvocationSyncTarget diagnostics and template short-circuit", () => {
  it("logs the orphan purge count when a promoted session's parent is gone", async () => {
    await withDb(async (db) => {
      const target = buildAgentComponentInvocationSyncSourceKey("purge-log");
      for (const id of ["purge-zombie", "purge-live"]) {
        await db.importer.importSession(
          skillSession(id, [SKILL_CONTENT_V1]),
          "claude"
        );
      }
      await prepareInvocationSyncTarget(
        db.prisma,
        target,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10
      );
      await db.run("DELETE FROM sessions WHERE id = ?", "purge-zombie");

      const logs: string[] = [];
      await prepareInvocationSyncTarget(
        db.prisma,
        target,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10,
        null,
        (message) => logs.push(message)
      );

      expect(logs).toContain(PURGE_LOG);
      const second: string[] = [];
      await prepareInvocationSyncTarget(
        db.prisma,
        target,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10,
        null,
        (message) => second.push(message)
      );
      expect(second).not.toContain(PURGE_LOG);
    });
  });

  it("promotes nothing when the target is the template key itself", async () => {
    await withDb(async (db) => {
      await db.importer.importSession(
        skillSession("self-target", [SKILL_CONTENT_V1]),
        "claude"
      );
      const before = await outboxCount(db);

      await prepareInvocationSyncTarget(
        db.prisma,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10
      );

      expect(await outboxCount(db)).toBe(before);
      const otherTarget = buildAgentComponentInvocationSyncSourceKey("real");
      await prepareInvocationSyncTarget(
        db.prisma,
        otherTarget,
        AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
        10
      );
      expect(await outboxCount(db)).toBeGreaterThan(before);
    });
  });
});

async function outboxCount(db: Db): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { count: number | bigint }[]
  >("SELECT COUNT(*) AS count FROM agent_component_invocation_sync_outbox");
  return Number(rows[0]?.count ?? 0);
}

async function withDb(run: (db: Db) => Promise<void>): Promise<void> {
  const dir = await makeInvocationSyncDir("iss-14203-promotion-");
  const db = await openDb(dir);
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
