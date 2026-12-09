import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-10T12:00:00.000Z";
const FALLBACK_LABEL = "Opus 4.8 (1M context)";
const REAL_MODEL_ID = "claude-opus-4-8";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function openDb(dir: string): Promise<Db> {
  return await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

function labelOnlySession(sessionId: string): NormalizedSession {
  return makeSession({
    sessionId,
    model: FALLBACK_LABEL,
    modelIsFallback: true,
  });
}

function realModelSession(sessionId: string): NormalizedSession {
  return makeSession({
    sessionId,
    model: REAL_MODEL_ID,
    modelIsFallback: false,
  });
}

async function queryModel(db: Db, sessionId: string): Promise<string | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ model: string | null }>
  >("SELECT model FROM sessions WHERE id = $1", sessionId);
  return rows[0]?.model ?? null;
}

test("a fresh real assistant model id upgrades a stored /model fallback label and re-syncs", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-model-upgrade-"));
  const db = await openDb(dir);
  try {
    const sessionId = "sess-fallback-then-real";

    await db.importer.importSession(labelOnlySession(sessionId), "claude");
    assert.equal(await queryModel(db, sessionId), FALLBACK_LABEL);

    const result = await db.importer.importSession(
      realModelSession(sessionId),
      "claude"
    );
    assert.equal(await queryModel(db, sessionId), REAL_MODEL_ID);
    assert.equal(result.skipped, false);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a fresh /model fallback label never clobbers a stored real assistant model id", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-model-sticky-"));
  const db = await openDb(dir);
  try {
    const sessionId = "sess-real-then-fallback";

    await db.importer.importSession(realModelSession(sessionId), "claude");
    assert.equal(await queryModel(db, sessionId), REAL_MODEL_ID);

    await db.importer.importSession(labelOnlySession(sessionId), "claude");
    assert.equal(await queryModel(db, sessionId), REAL_MODEL_ID);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
