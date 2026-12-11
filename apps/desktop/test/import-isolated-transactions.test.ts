import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const NOW = "2026-06-16T12:00:00.000Z";

function makeSession(sessionId: string, activity = true): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/sandbox/project",
    model: "gpt-5",
    startedAt: NOW,
    endedAt: "2026-06-16T12:05:00.000Z",
    userMessages: 1,
    assistantMessages: 1,
    entrypoint: "codex",
    tokensByModel: {
      "gpt-5": { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 },
    },
    messageTimestamps: activity ? ["2026-06-16T12:01:00.000Z"] : [],
    tokenSeries: [
      {
        timestamp: "2026-06-16T12:01:00.000Z",
        model: "gpt-5",
        input: 100,
        output: 50,
        cacheRead: 0,
        cacheWrite: 0,
      },
    ],
  });
}

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function countRows(db: Db, sql: string, ...params: unknown[]) {
  const rows = await db.prisma.client.$queryRawUnsafe<{ n: number }[]>(
    sql,
    ...params
  );
  return Number(rows[0]?.n ?? 0);
}

async function openDb(dir: string, log?: (m: string) => void): Promise<Db> {
  return await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
    log,
  });
}

test("a mid-pipeline group failure does not abort the import; earlier and later groups still commit", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-isolated-tol-"));
  const logs: string[] = [];
  const db = await openDb(dir, (m) => logs.push(m));
  try {
    await db.run(
      `CREATE TRIGGER _fault_block_token_events
         BEFORE INSERT ON token_events
         BEGIN SELECT RAISE(ABORT, 'fault: token_events write blocked'); END`
    );

    const result = await db.importer.importSession(
      makeSession("sess-tolerance"),
      "codex"
    );

    assert.notEqual(result.failed, true, "import must not be marked failed");
    assert.equal(
      result.incomplete,
      true,
      "partial import is flagged incomplete"
    );

    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM sessions WHERE id = $1",
        "sess-tolerance"
      ),
      1,
      "session row committed (gating group)"
    );
    assert.ok(
      (await countRows(
        db,
        "SELECT COUNT(*) AS n FROM events WHERE session_id = $1",
        "sess-tolerance"
      )) >= 1,
      "events committed (group 2)"
    );
    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM token_usage WHERE session_id = $1",
        "sess-tolerance"
      ),
      1,
      "token_usage committed (group 3, before the failed group)"
    );

    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM session_analytics WHERE session_id = $1",
        "sess-tolerance"
      ),
      1,
      "analytics rollup committed (last group, AFTER the failed group)"
    );

    assert.ok(
      logs.some((m) => m.includes("token_events") && m.includes("failed")),
      "the token_events group failure was logged"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-2273: a metrics-emission failure is best-effort — the import still completes and the analytics rollup commits", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-isolated-metrics-"));
  const logs: string[] = [];
  const db = await openDb(dir, (m) => logs.push(m));
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DROP TABLE session_activity_metrics");

    const result = await db.importer.importSession(
      makeSession("sess-metrics-drop"),
      "codex"
    );

    assert.notEqual(result.failed, true, "import must not be marked failed");
    assert.notEqual(
      result.incomplete,
      true,
      "a best-effort metrics failure must not force a re-import"
    );
    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM session_analytics WHERE session_id = $1",
        "sess-metrics-drop"
      ),
      1,
      "analytics rollup committed despite the metrics-emission failure"
    );
    assert.ok(
      logs.some(
        (m) => m.includes("activity_metrics") && m.includes("best-effort")
      ),
      `expected a best-effort metrics log, got: ${logs.join(" | ")}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a session+main-agent (gating) group failure marks the import failed and rolls back the session row", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-isolated-gate-"));
  const db = await openDb(dir);
  try {
    await db.run("DROP TABLE agents");

    const result = await db.importer.importSession(
      makeSession("sess-gate"),
      "codex"
    );

    assert.equal(result.failed, true, "import reported failed");
    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM sessions WHERE id = $1",
        "sess-gate"
      ),
      0,
      "session row rolled back (gating group is atomic)"
    );
    assert.equal(
      await countRows(
        db,
        "SELECT COUNT(*) AS n FROM events WHERE session_id = $1",
        "sess-gate"
      ),
      0,
      "no events written (later groups never ran)"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("re-importing the same session is skipped and leaves row counts stable", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "import-isolated-idem-"));
  const db = await openDb(dir);
  try {
    const first = await db.importer.importSession(
      makeSession("sess-idem", false),
      "codex"
    );
    assert.equal(first.skipped, false, "first import writes the session");

    const counts = async () => ({
      sessions: await countRows(
        db,
        "SELECT COUNT(*) AS n FROM sessions WHERE id = $1",
        "sess-idem"
      ),
      events: await countRows(
        db,
        "SELECT COUNT(*) AS n FROM events WHERE session_id = $1",
        "sess-idem"
      ),
      tokenUsage: await countRows(
        db,
        "SELECT COUNT(*) AS n FROM token_usage WHERE session_id = $1",
        "sess-idem"
      ),
      tokenEvents: await countRows(
        db,
        "SELECT COUNT(*) AS n FROM token_events WHERE session_id = $1",
        "sess-idem"
      ),
    });
    const before = await counts();

    const second = await db.importer.importSession(
      makeSession("sess-idem", false),
      "codex"
    );
    assert.equal(second.skipped, true, "re-import is a no-op (skipped)");

    assert.deepEqual(
      await counts(),
      before,
      "row counts are identical after the second import"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
