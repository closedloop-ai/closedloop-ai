import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-09-01T12:00:00.000Z";
let opened: { db: SqliteDb; dir: string } | null = null;
const logged: string[] = [];

async function openDb(): Promise<SqliteDb> {
  if (!opened) {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7229-payload-"));
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "api",
      now: () => NOW,
      log: (message: string) => {
        logged.push(message);
      },
    });
    opened = { db, dir };
  }
  logged.length = 0;
  return opened.db;
}

function costOmissionLogs(sessionId: string): string[] {
  return logged.filter(
    (line) => line.includes(sessionId) && line.includes("authoritative cost")
  );
}

afterAll(async () => {
  if (opened) {
    const { db, dir } = opened;
    opened = null;
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function seedSession(
  db: SqliteDb,
  sessionId: string,
  authoritativeCostUsd: number | null
): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, last_activity_at, harness, user_id, organization_id, authoritative_cost_usd)
     VALUES ($1, $1, 'inactive', $2, $2, $2, 'claude_code', NULL, NULL, $3)`,
    sessionId,
    NOW,
    authoritativeCostUsd
  );
}

async function syncedPayload(db: SqliteDb, sessionId: string) {
  const [synced] = await db.syncSource.loadSyncedSessions([sessionId], {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  });
  if (!synced) {
    throw new Error(`session ${sessionId} did not hydrate into a payload`);
  }
  return synced as Record<string, unknown>;
}

describe("authoritativeCostUsd in the sync payload (ISS-7229)", () => {
  test("carries a captured figure", async () => {
    const db = await openDb();
    await seedSession(db, "payload-captured", 1502.1);

    assert.equal(
      (await syncedPayload(db, "payload-captured")).authoritativeCostUsd,
      1502.1
    );
  });

  test("carries a REPORTED zero, which is a measurement", async () => {
    const db = await openDb();
    await seedSession(db, "payload-zero", 0);

    const payload = await syncedPayload(db, "payload-zero");
    assert.equal(payload.authoritativeCostUsd, 0);
    assert.ok(
      Object.hasOwn(payload, "authoritativeCostUsd"),
      "a reported zero must be SENT, not omitted"
    );
  });

  test("OMITS the key entirely when nothing was captured", async () => {
    const db = await openDb();
    await seedSession(db, "payload-uncaptured", null);

    const payload = await syncedPayload(db, "payload-uncaptured");
    assert.equal(
      Object.hasOwn(payload, "authoritativeCostUsd"),
      false,
      "an uncaptured session must omit the key, never send null"
    );
    assert.deepEqual(costOmissionLogs("payload-uncaptured"), []);
  });

  test("REPORTS an omission when the column holds a figure it will not publish", async () => {
    const db = await openDb();
    await seedSession(db, "payload-refused", -1);

    const payload = await syncedPayload(db, "payload-refused");
    assert.equal(
      Object.hasOwn(payload, "authoritativeCostUsd"),
      false,
      "an unpublishable figure must not reach the wire"
    );
    const reported = costOmissionLogs("payload-refused");
    assert.equal(reported.length, 1, `expected one report, got: ${reported}`);
  });
});
