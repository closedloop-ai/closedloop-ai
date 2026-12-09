import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { importPhaseDerivedRollups } from "../src/main/database/write-core-import-phases-rollups.js";
import { ClaudeCodeOtelSignalType } from "../src/main/otel/claude-code-otel-signal-contract.js";
import { persistClaudeCodeOtelSignals } from "../src/main/otel/claude-code-persistence.js";
import { makeSession } from "./normalized-session-test-utils.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-08-31T12:00:00.000Z";
const LATER_NOW = "2026-08-31T13:00:00.000Z";
let opened: { db: SqliteDb; dir: string } | null = null;

async function openDb(): Promise<SqliteDb> {
  if (!opened) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7229-auth-cost-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "api",
      now: () => NOW,
    });
    opened = { db, dir };
  }
  return opened.db;
}

afterAll(async () => {
  if (opened) {
    const { db, dir } = opened;
    opened = null;
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function seedSession(db: SqliteDb, sessionId: string): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness, user_id, organization_id)
     VALUES ($1, $1, 'inactive', $2, $2, $2, 'claude_code', NULL, NULL)`,
    sessionId,
    NOW
  );
}

function costSignal(
  sessionId: string,
  costUsd: number,
  overrides: { model?: string; observedAt?: string } = {}
) {
  return {
    type: ClaudeCodeOtelSignalType.CostUsage,
    sessionId,
    model: overrides.model ?? "claude-opus-4-8",
    observedAt: overrides.observedAt ?? NOW,
    costUsd,
  };
}

async function persist(
  db: SqliteDb,
  events: ReturnType<typeof costSignal>[],
  now?: string
): Promise<void> {
  const summary = await persistClaudeCodeOtelSignals(
    { prisma: db.prisma, events },
    now === undefined ? {} : { now: () => now }
  );
  if (summary.rejected !== 0 || summary.accepted !== events.length) {
    throw new Error(
      `fixture signals must be admissible to the persister: accepted=${summary.accepted} rejected=${summary.rejected} of ${events.length}`
    );
  }
}

async function storedUpdatedAt(
  db: SqliteDb,
  sessionId: string
): Promise<string | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { updated_at: string | null }[]
  >("SELECT updated_at FROM sessions WHERE id = $1", sessionId);
  return rows[0]?.updated_at ?? null;
}

async function storedCost(
  db: SqliteDb,
  sessionId: string
): Promise<number | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { authoritative_cost_usd: number | null }[]
  >("SELECT authoritative_cost_usd FROM sessions WHERE id = $1", sessionId);
  const value = rows[0]?.authoritative_cost_usd ?? null;
  return value === null ? null : Number(value);
}

async function runImportRollupPhase(
  db: SqliteDb,
  sessionId: string,
  now: string = NOW
): Promise<void> {
  await db.prisma.write((client) =>
    client.$transaction((tx) =>
      importPhaseDerivedRollups(
        tx,
        {
          session: makeSession({ sessionId }),
          now,
          log: () => undefined,
        },
        async () => {}
      )
    )
  );
}

describe("sessions.authoritative_cost_usd rollup (ISS-7229)", () => {
  test("sums every captured cost event for the session", async () => {
    const db = await openDb();
    await seedSession(db, "sum-session");
    await persist(db, [
      costSignal("sum-session", 1.5),
      costSignal("sum-session", 2.25, {
        observedAt: "2026-08-31T12:05:00.000Z",
      }),
    ]);

    assert.equal(await storedCost(db, "sum-session"), 3.75);
  });

  test("sums ACROSS models rather than keeping only the last one", async () => {
    const db = await openDb();
    await seedSession(db, "multi-model-session");
    await persist(db, [
      costSignal("multi-model-session", 4, { model: "claude-opus-4-8" }),
      costSignal("multi-model-session", 0.5, { model: "claude-haiku-4-5" }),
    ]);

    assert.equal(await storedCost(db, "multi-model-session"), 4.5);
  });

  test("leaves a session with NO cost events null, never 0", async () => {
    const db = await openDb();
    await seedSession(db, "uncaptured-session");
    await runImportRollupPhase(db, "uncaptured-session");

    assert.equal(await storedCost(db, "uncaptured-session"), null);
  });

  test("clears a stale total when the session's cost events are gone", async () => {
    const db = await openDb();
    await seedSession(db, "emptied-session");
    await persist(db, [costSignal("emptied-session", 5)]);
    assert.equal(await storedCost(db, "emptied-session"), 5);

    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "DELETE FROM claude_code_cost_event WHERE session_id = $1",
        "emptied-session"
      )
    );
    await runImportRollupPhase(db, "emptied-session");

    assert.equal(await storedCost(db, "emptied-session"), null);
  });

  test("advances the sync cursor when the rolled-up figure actually changes", async () => {
    const db = await openDb();
    await seedSession(db, "cursor-advances");
    const before = await storedUpdatedAt(db, "cursor-advances");

    await persist(db, [costSignal("cursor-advances", 7)]);

    assert.equal(await storedCost(db, "cursor-advances"), 7);
    const after = await storedUpdatedAt(db, "cursor-advances");
    assert.notEqual(after, before);
    assert.ok(
      after !== null && before !== null && after > before,
      `cursor must move forward: ${before} -> ${after}`
    );
  });

  test("advances the cursor forward, never back, when the stored watermark is ahead", async () => {
    const db = await openDb();
    await seedSession(db, "cursor-ahead");
    const FUTURE = "2099-01-01T00:00:00.000Z";
    await db.run(
      "UPDATE sessions SET updated_at = $1 WHERE id = $2",
      FUTURE,
      "cursor-ahead"
    );

    await persist(db, [costSignal("cursor-ahead", 9)]);

    assert.equal(await storedCost(db, "cursor-ahead"), 9);
    const after = await storedUpdatedAt(db, "cursor-ahead");
    assert.equal(after, "2099-01-01T00:00:00.001Z");
    assert.ok(
      after !== null && after > FUTURE,
      `the cursor must never regress: ${FUTURE} -> ${after}`
    );
  });

  test("advances the cursor PAST a stored watermark equal to the caller's clock", async () => {
    const db = await openDb();
    await seedSession(db, "cursor-tie");
    const before = await storedUpdatedAt(db, "cursor-tie");
    assert.equal(before, NOW, "fixture: the row must start at the pass clock");

    await persist(db, [costSignal("cursor-tie", 11)], NOW);

    assert.equal(await storedCost(db, "cursor-tie"), 11);
    const after = await storedUpdatedAt(db, "cursor-tie");
    assert.ok(
      after !== null && after > NOW,
      `a changed figure must clear the tie it was written into: ${before} -> ${after}`
    );
  });

  test("stamps a row whose watermark is NULL rather than writing NULL back", async () => {
    const db = await openDb();
    await seedSession(db, "cursor-null");
    await db.run(
      "UPDATE sessions SET updated_at = NULL WHERE id = $1",
      "cursor-null"
    );
    assert.equal(
      await storedUpdatedAt(db, "cursor-null"),
      null,
      "fixture: the row must start with no watermark"
    );

    await persist(db, [costSignal("cursor-null", 13)], LATER_NOW);

    assert.equal(await storedCost(db, "cursor-null"), 13);
    assert.equal(await storedUpdatedAt(db, "cursor-null"), LATER_NOW);
  });

  test("leaves the sync cursor alone when the rollup is a no-op", async () => {
    const db = await openDb();
    await seedSession(db, "cursor-holds");
    const before = await storedUpdatedAt(db, "cursor-holds");

    await runImportRollupPhase(db, "cursor-holds", LATER_NOW);

    assert.equal(await storedCost(db, "cursor-holds"), null);
    assert.equal(await storedUpdatedAt(db, "cursor-holds"), before);
  });

  test("keeps a REPORTED zero as 0, distinct from uncaptured", async () => {
    const db = await openDb();
    await seedSession(db, "free-session");
    await persist(db, [costSignal("free-session", 0)]);

    assert.equal(await storedCost(db, "free-session"), 0);
  });

  test("REJECTS a cost point too large for the cloud column to hold", async () => {
    const db = await openDb();
    await seedSession(db, "oversized-session");

    const summary = await persistClaudeCodeOtelSignals({
      prisma: db.prisma,
      events: [costSignal("oversized-session", 1e100)],
    });

    assert.equal(summary.accepted, 0, "an unstorable point must not be kept");
    assert.equal(await storedCost(db, "oversized-session"), null);
  });

  test("keeps a large-but-storable cost", async () => {
    const db = await openDb();
    await seedSession(db, "large-session");
    await persist(db, [costSignal("large-session", 99_999_999)]);

    assert.equal(await storedCost(db, "large-session"), 99_999_999);
  });

  test("recomputes from scratch, so a replayed export cannot double-count", async () => {
    const db = await openDb();
    await seedSession(db, "replay-session");
    const batch = [costSignal("replay-session", 3.5)];

    await persist(db, batch);
    assert.equal(await storedCost(db, "replay-session"), 3.5);

    await persist(db, batch);
    assert.equal(await storedCost(db, "replay-session"), 3.5);
  });

  test("the IMPORT phase rolls up events that landed before the session did", async () => {
    const db = await openDb();
    await persist(db, [costSignal("import-ordering-session", 2.5)]);
    await seedSession(db, "import-ordering-session");
    assert.equal(await storedCost(db, "import-ordering-session"), null);

    await runImportRollupPhase(db, "import-ordering-session");

    assert.equal(await storedCost(db, "import-ordering-session"), 2.5);
  });

  test("rolls up a session whose row does not exist yet without failing the batch", async () => {
    const db = await openDb();
    await persist(db, [costSignal("not-yet-imported", 7.25)]);

    const rows = await db.prisma.client.$queryRawUnsafe<{ n: number }[]>(
      "SELECT COUNT(*) AS n FROM claude_code_cost_event WHERE session_id = $1",
      "not-yet-imported"
    );
    assert.equal(Number(rows[0]?.n ?? 0), 1);

    await seedSession(db, "not-yet-imported");
    await persist(db, [
      costSignal("not-yet-imported", 1, {
        observedAt: "2026-08-31T12:10:00.000Z",
      }),
    ]);
    assert.equal(await storedCost(db, "not-yet-imported"), 8.25);
  });
});
