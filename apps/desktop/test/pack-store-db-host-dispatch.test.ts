import assert from "node:assert/strict";
import { test } from "vitest";
import {
  DB_HOST_STORE_OP_PREFIX,
  dispatchDbHostStoreOp,
} from "../src/main/database/db-host/db-host-store-op-registry.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  PackStoreReadOp,
  upsertPack,
  upsertSkill,
} from "../src/main/packs/pack-store.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

const PACK_ID = "dispatch-pack";
const OTHER_PACK_ID = "dispatch-other-pack";
const HARNESS = "claude";
const INSTALL_PATH = "/packs/dispatch-pack";
const OTHER_INSTALL_PATH = "/packs/dispatch-other-pack";
const SKILL_NAME = "dispatch-skill";
const OTHER_SKILL_NAME = "dispatch-other-skill";
const SESSION_ID = "dispatch-session";
const OTHER_SESSION_ID = "dispatch-other-session";
const RECENT_ISO = new Date(Date.now() - 60 * 60_000).toISOString();

async function seed(db: RawDb, prisma: DesktopPrisma): Promise<void> {
  for (const [packId, installPath, skillName, sessionId] of [
    [PACK_ID, INSTALL_PATH, SKILL_NAME, SESSION_ID],
    [OTHER_PACK_ID, OTHER_INSTALL_PATH, OTHER_SKILL_NAME, OTHER_SESSION_ID],
  ] as const) {
    await upsertPack(prisma, {
      pack_id: packId,
      harness: HARNESS,
      install_path: installPath,
      install_kind: "plugin",
    });
    await upsertSkill(prisma, {
      skill_id: `${skillName}-id`,
      pack_id: packId,
      harness: HARNESS,
      install_path: installPath,
      name: skillName,
    });
    await db.query(
      `INSERT INTO sessions (id, name, status, cwd, harness, started_at)
       VALUES ($1, $2, 'running', '/work', $3, $4)`,
      [sessionId, `Session ${sessionId}`, HARNESS, RECENT_ISO]
    );
    await db.query(
      `INSERT INTO events (id, session_id, event_type, data, created_at)
       VALUES ($1, $2, 'UserPromptSubmit', $3, $4)`,
      [
        `${sessionId}-prompt`,
        sessionId,
        JSON.stringify({ prompt: `/${skillName} go` }),
        RECENT_ISO,
      ]
    );
  }
}

test("ISS-6753: production store IPC dispatch reaches every packStore read op", async () => {
  const opened = await openTestPrisma();
  const db = { prisma: opened.prisma } as SqliteAgentDatabase;
  try {
    await seed(opened.db, opened.prisma);

    const dispatch = (op: PackStoreReadOp, args: unknown[]) =>
      dispatchDbHostStoreOp({}, db, `${DB_HOST_STORE_OP_PREFIX}${op}`, args);

    const skills = await dispatch(PackStoreReadOp.ListSkills, []);
    assert.deepEqual(
      (skills as { name: string }[]).map((skill) => skill.name),
      [OTHER_SKILL_NAME, SKILL_NAME]
    );

    const invocations = await dispatch(PackStoreReadOp.ListSkillInvocations, [
      SKILL_NAME,
    ]);
    assert.deepEqual(
      (invocations as { sessionId: string }[]).map((row) => row.sessionId),
      [SESSION_ID]
    );

    assert.deepEqual(
      await dispatch(PackStoreReadOp.ListSkillInvocations, ["no-such-skill"]),
      [],
      "an unknown skill name resolves to no invocations"
    );
  } finally {
    await opened.close();
  }
});

test("ISS-6753: a packStore op rejects an argument that is not a string id", async () => {
  const opened = await openTestPrisma();
  const db = { prisma: opened.prisma } as SqliteAgentDatabase;
  try {
    await assert.rejects(async () => {
      await dispatchDbHostStoreOp(
        {},
        db,
        `${DB_HOST_STORE_OP_PREFIX}${PackStoreReadOp.ListSkillInvocations}`,
        [{ name: SKILL_NAME }]
      );
    });
  } finally {
    await opened.close();
  }
});

test("ISS-6753: an inherited-member op name is not found, not called", async () => {
  const opened = await openTestPrisma();
  const db = { prisma: opened.prisma } as SqliteAgentDatabase;
  try {
    for (const inherited of ["constructor", "__proto__", "toString"]) {
      await assert.rejects(
        async () => {
          await dispatchDbHostStoreOp(
            {},
            db,
            `${DB_HOST_STORE_OP_PREFIX}${inherited}`,
            []
          );
        },
        { message: `db-host store op not found: store:${inherited}` },
        `store:${inherited} must not resolve to an inherited member`
      );
    }
  } finally {
    await opened.close();
  }
});
