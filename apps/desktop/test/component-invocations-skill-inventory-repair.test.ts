import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ComponentResolvedState } from "@repo/api/src/types/agent-component";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { DATA_REVISION_MAINTENANCE_STALE } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { PrismaClient } from "../src/main/database/generated/client.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { repairSkillShadowedCommandInventory } from "../src/main/database/skill-shadow-inventory-maintenance.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import type { WriteQueueRunOptions } from "../src/main/database/write-queue.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-08-05T17:00:00.000Z";
const INVOKED_AT = "2026-08-05T17:00:01.000Z";
const SKILL_KEY = "prune-tests";
const SLASH_KEY = "/prune-tests";
const Kind = AgentComponentInvocationKind;

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

describe("ISS-5260 phantom inventory rows on an already-populated store", () => {
  test("a pre-existing phantom command row is deleted and its sessions parked", async () => {
    await withDb("aci-inv-repair-preexisting-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        slashSession("session-preexisting"),
        "claude"
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), [SLASH_KEY]);
      assert.equal(
        await sessionRevision(db, "session-preexisting"),
        effectiveDataRevision()
      );

      await promoteSkillToResolved(db, SKILL_KEY);
      const repair = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(repair, {
        deletedComponents: 1,
        markedSessions: 1,
      });
      assert.deepEqual(await componentKeys(db, Kind.Command), []);
      assert.equal(
        await sessionRevision(db, "session-preexisting"),
        DATA_REVISION_MAINTENANCE_STALE
      );
    });
  });

  test("a phantom delete failure returns a failed empty repair but keeps the session it already parked", async () => {
    await withDb("aci-inv-repair-delete-fail-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        slashSession("session-delete-fail"),
        "claude"
      );
      await promoteSkillToResolved(db, SKILL_KEY);

      const failing = failSecondWrite(db.prisma);
      const logs: string[] = [];
      const repair = await repairSkillShadowedCommandInventory(
        failing.prisma,
        (message) => logs.push(message)
      );

      assert.equal(failing.attempts(), 2);
      assert.deepEqual(repair, {
        deletedComponents: 0,
        markedSessions: 0,
        failed: true,
      });
      assert.deepEqual(await componentKeys(db, Kind.Command), [SLASH_KEY]);
      assert.equal(logs.length, 1);
      assert.match(logs[0], PHANTOM_DELETE_FAILURE_RE);
      assert.equal(
        await sessionRevision(db, "session-delete-fail"),
        DATA_REVISION_MAINTENANCE_STALE,
        "the stale marking committed before the delete rejected"
      );

      const second = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(second, { deletedComponents: 1, markedSessions: 0 });
      assert.deepEqual(await componentKeys(db, Kind.Command), []);
    });
  });

  test("a second pass over a repaired store repairs nothing", async () => {
    await withDb("aci-inv-repair-idempotent-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        slashSession("session-idempotent"),
        "claude"
      );
      await promoteSkillToResolved(db, SKILL_KEY);

      await repairSkillShadowedCommandInventory(db.prisma, () => undefined);
      const second = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(second, { deletedComponents: 0, markedSessions: 0 });
    });
  });

  test("a vouched command sharing a skill's bare name is never deleted", async () => {
    await withDb("aci-inv-repair-vouched-", async (db) => {
      await insertSkillComponent(db, "deploy", ComponentResolvedState.Resolved);
      await insertCommandComponent(db, "/deploy", "# Deploy the thing");

      const repair = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(repair, { deletedComponents: 0, markedSessions: 0 });
      assert.deepEqual(await componentKeys(db, Kind.Command), ["/deploy"]);
    });
  });

  test("a double-slashed command is not matched against a bare-named skill", async () => {
    await withDb("aci-inv-repair-slashrun-", async (db) => {
      await insertSkillComponent(db, "deploy", ComponentResolvedState.Resolved);
      await insertCommandComponent(db, "//deploy", null);

      const repair = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(repair, { deletedComponents: 0, markedSessions: 0 });
      assert.deepEqual(await componentKeys(db, Kind.Command), ["//deploy"]);
    });
  });

  // exists — it must not license deleting a command row.
  test("an UNRESOLVED skill does not license deleting the command row", async () => {
    await withDb("aci-inv-repair-unresolved-skill-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        slashSession("session-unresolved"),
        "claude"
      );

      const repair = await repairSkillShadowedCommandInventory(
        db.prisma,
        () => undefined
      );

      assert.deepEqual(repair, { deletedComponents: 0, markedSessions: 0 });
      assert.deepEqual(await componentKeys(db, Kind.Command), [SLASH_KEY]);
    });
  });
});

describe("ISS-5260 a skill that resolves after its sessions were sealed", () => {
  test("the repair plus rebuild re-points a session imported before resolution", async () => {
    await withDb("aci-inv-repair-late-resolve-", async (db) => {
      await insertSkillComponent(
        db,
        SKILL_KEY,
        ComponentResolvedState.Unresolved
      );
      await db.importer.importSession(
        slashSession("session-late-resolve"),
        "claude"
      );
      assert.deepEqual(
        await invocationKeys(db, "session-late-resolve", Kind.Command),
        [SLASH_KEY]
      );

      await promoteSkillToResolved(db, SKILL_KEY);
      await repairSkillShadowedCommandInventory(db.prisma, () => undefined);
      const rebuilt = await db.rebuildComponentInvocationsFromStoredRows(
        "session-late-resolve",
        effectiveDataRevision()
      );

      assert.equal(rebuilt.rebuilt, true);
      assert.deepEqual(
        await invocationKeys(db, "session-late-resolve", Kind.Command),
        []
      );
      assert.deepEqual(
        await invocationKeys(db, "session-late-resolve", Kind.Skill),
        [SKILL_KEY]
      );
      assert.deepEqual(await componentKeys(db, Kind.Command), []);
    });
  });
});

async function withDb(
  prefix: string,
  body: (db: Db) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await body(db);
  } finally {
    await db.close();
    await rm(dir, { force: true, recursive: true });
  }
}

function slashSession(sessionId: string): ReturnType<typeof makeSession> {
  return makeSession({
    endedAt: "2026-08-05T17:30:00.000Z",
    messages: [{ role: "human", text: SLASH_KEY, timestamp: INVOKED_AT }],
    sessionId,
    slashCommands: [{ name: SLASH_KEY, timestamp: INVOKED_AT }],
    startedAt: NOW,
  });
}

function insertSkillComponent(
  db: Db,
  componentKey: string,
  resolvedState: ComponentResolvedState
): Promise<unknown> {
  return db.run(
    `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`,
    `component-skill-${componentKey}`,
    Kind.Skill,
    componentKey,
    resolvedState,
    resolvedState === ComponentResolvedState.Resolved
      ? `---\nname: ${componentKey}\n---\nDo the thing.\n`
      : null,
    NOW
  );
}

function promoteSkillToResolved(
  db: Db,
  componentKey: string
): Promise<unknown> {
  return db.run(
    `UPDATE agent_components
        SET resolved_state = $1, content = $2
      WHERE component_kind = $3 AND component_key = $4`,
    ComponentResolvedState.Resolved,
    `---\nname: ${componentKey}\n---\nDo the thing.\n`,
    Kind.Skill,
    componentKey
  );
}

function insertCommandComponent(
  db: Db,
  componentKey: string,
  content: string | null
): Promise<unknown> {
  return db.run(
    `INSERT INTO agent_components
       (id, component_kind, external_id, component_key, resolved_state,
        content, first_seen_at, last_seen_at)
     VALUES ($1, $2, $3, $3, $4, $5, $6, $6)`,
    `component-command-${componentKey}`,
    Kind.Command,
    componentKey,
    ComponentResolvedState.Unresolved,
    content,
    NOW
  );
}

function componentKeys(db: Db, componentKind: string): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key
         FROM agent_components
        WHERE component_kind = $1 AND uninstalled_at IS NULL
        ORDER BY component_key`,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function invocationKeys(
  db: Db,
  sessionId: string,
  componentKind: string
): Promise<string[]> {
  return db.prisma.client
    .$queryRawUnsafe<{ component_key: string }[]>(
      `SELECT component_key
         FROM agent_component_invocations
        WHERE session_id = $1 AND component_kind = $2
        ORDER BY component_key`,
      sessionId,
      componentKind
    )
    .then((rows) => rows.map((row) => row.component_key));
}

function sessionRevision(db: Db, sessionId: string): Promise<number> {
  return db.prisma.client
    .$queryRawUnsafe<{ data_revision: number }[]>(
      "SELECT data_revision FROM sessions WHERE id = $1",
      sessionId
    )
    .then((rows) => Number(rows[0]?.data_revision));
}

function failSecondWrite(prisma: DesktopPrisma): {
  prisma: DesktopPrisma;
  attempts: () => number;
} {
  let attempts = 0;
  return {
    prisma: {
      ...prisma,
      write: async <T>(
        fn: (client: PrismaClient) => Promise<T>,
        token?: string,
        opts?: WriteQueueRunOptions
      ): Promise<T> => {
        attempts += 1;
        if (attempts === 2) {
          throw new Error("phantom delete failed");
        }
        return await prisma.write(fn, token, opts);
      },
    },
    attempts: () => attempts,
  };
}

const PHANTOM_DELETE_FAILURE_RE =
  /inventory repair failed: phantom delete failed/;
