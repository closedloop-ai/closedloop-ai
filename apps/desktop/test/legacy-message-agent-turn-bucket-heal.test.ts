import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path, { join } from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.js";
import ts from "typescript6";
import { test } from "vitest";
import { recomputeLegacyMessageAgentTurnBuckets } from "../src/main/database/session-analytics-maintenance.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-06-21T12:00:00.000Z";
const TS = "2026-06-20T08:00:00.000Z";
const ASSISTANT_TS = "2026-06-20T08:01:00.000Z";

const BOOT_MAINTENANCE_PATH = join(
  import.meta.dirname,
  "../src/main/database/boot-maintenance.ts"
);

const HEAL_FN = "recomputeLegacyMessageAgentTurnBuckets";

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8259-legacy-heal-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  return { db, dir };
}

async function bucketsFor(
  db: SqliteDb,
  id: string
): Promise<{ turn_kind: string; turn_count: number }[]> {
  return await db.prisma.client.$queryRawUnsafe<
    { turn_kind: string; turn_count: number }[]
  >(
    `SELECT turn_kind, turn_count FROM session_turn_bucket
      WHERE session_id = $1 ORDER BY turn_kind`,
    id
  );
}

test("ISS-8259: the heal reaches a no-series session that already has human buckets", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-legacy', 'completed', 'codex', $1, $1, $2)`,
      TS,
      `{"entrypoint":"codex-tui","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"},{"role":"human","timestamp":"${TS}"}],"tokenSeries":[]}`
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-series', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"cli","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"},{"role":"human","timestamp":"${TS}"}],"tokenSeries":[{"timestamp":"${ASSISTANT_TS}","model":"m","input":1,"output":1}]}`
    );
    await db.run(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens)
       VALUES ('sess-series', 'm', $1, 1, 1, 0, 0)`,
      ASSISTANT_TS
    );

    await db.run(
      `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
       VALUES ('sess-legacy', $1, 'human', 1), ('sess-series', $1, 'human', 1)`,
      TS
    );

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );

    assert.deepEqual(await bucketsFor(db, "sess-legacy"), [
      { turn_kind: "agent", turn_count: 1 },
      { turn_kind: "human", turn_count: 1 },
    ]);
    assert.deepEqual(await bucketsFor(db, "sess-series"), [
      { turn_kind: "human", turn_count: 1 },
    ]);
    assert.ok(
      logs.some((m) =>
        m.includes("legacy-message agent turn-bucket recompute complete")
      ),
      "the pass must report what it healed"
    );

    const logs2: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs2.push(m)
    );
    assert.equal(logs2.length, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8398: the heal carries the zone-less reading onto an already-imported session", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-zoneless', 'completed', 'codex', $1, $1, $2)`,
      TS,
      '{"entrypoint":"codex-tui","messages":[{"role":"assistant","timestamp":"2026-06-20T08:01:00"},{"role":"human","timestamp":"2026-06-20T08:00:00.000Z"}],"tokenSeries":[]}'
    );
    await db.run(
      `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
       VALUES ('sess-zoneless', $1, 'human', 1)`,
      TS
    );

    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, () => {});

    assert.deepEqual(
      await bucketsFor(db, "sess-zoneless"),
      [
        { turn_kind: "agent", turn_count: 1 },
        { turn_kind: "human", turn_count: 1 },
      ],
      "the zone-less assistant row heals into an Agent bucket"
    );
    const [row] = await db.prisma.client.$queryRawUnsafe<{ ts: string }[]>(
      `SELECT ts FROM session_turn_bucket
        WHERE session_id = 'sess-zoneless' AND turn_kind = 'agent'`
    );
    assert.equal(row?.ts, "2026-06-20T08:01:00.000Z");

    const logs2: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs2.push(m)
    );
    assert.equal(logs2.length, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8398: the heal reaches a MIXED session that already holds an agent bucket", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-mixed', 'completed', 'codex', $1, $1, $2)`,
      TS,
      '{"entrypoint":"codex-tui","messages":[{"role":"assistant","timestamp":"2026-06-20T08:01:00.000Z"},{"role":"assistant","timestamp":"2026-06-20T09:02:00"},{"role":"human","timestamp":"2026-06-20T08:00:00.000Z"}],"tokenSeries":[]}'
    );
    await db.run(
      `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
       VALUES ('sess-mixed', $1, 'human', 1), ('sess-mixed', $2, 'agent', 1)`,
      TS,
      ASSISTANT_TS
    );

    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, () => {});

    assert.deepEqual(
      await db.prisma.client.$queryRawUnsafe<
        { ts: string; turn_kind: string }[]
      >(
        `SELECT ts, turn_kind FROM session_turn_bucket
          WHERE session_id = 'sess-mixed' ORDER BY turn_kind, ts`
      ),
      [
        { ts: "2026-06-20T08:01:00.000Z", turn_kind: "agent" },
        { ts: "2026-06-20T09:02:00.000Z", turn_kind: "agent" },
        { ts: TS, turn_kind: "human" },
      ],
      "the zone-less assistant row is added WITHOUT losing the canonical one"
    );

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );
    assert.equal(logs.length, 0, "a healed mixed session is not rewritten");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-9864: the heal carries a >100-message session past the old 100-row window", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    const messages = Array.from({ length: 150 }, (_, i) => ({
      role: "assistant",
      timestamp: `2026-06-20T08:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
    }));
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-long-legacy', $1, 'codex', $2, $2, $3)`,
      SESSION_STATUS.INACTIVE,
      TS,
      JSON.stringify({ entrypoint: "codex-tui", messages, tokenSeries: [] })
    );
    for (const row of messages.slice(0, 100)) {
      await db.run(
        `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
         VALUES ('sess-long-legacy', $1, 'agent', 1)`,
        row.timestamp
      );
    }

    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, () => {});

    const total = (
      await db.prisma.client.$queryRawUnsafe<{ total: number | bigint }[]>(
        `SELECT COALESCE(SUM(turn_count), 0) AS total FROM session_turn_bucket
          WHERE session_id = 'sess-long-legacy' AND turn_kind = 'agent'`
      )
    )[0];
    assert.equal(Number(total.total), 150, "every assistant row is bucketed");

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );
    assert.equal(logs.length, 0, "a healed long session is not rewritten");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: one malformed metadata row does not abort the whole heal", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-bad', 'completed', 'claude_code', $1, $1, '{not valid json')`,
      TS
    );
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-ok', 'completed', 'codex', $1, $1, $2)`,
      TS,
      `{"entrypoint":"codex-tui","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"}],"tokenSeries":[]}`
    );

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );

    assert.deepEqual(
      await bucketsFor(db, "sess-ok"),
      [{ turn_kind: "agent", turn_count: 1 }],
      "the valid session must heal despite the malformed neighbour"
    );
    assert.deepEqual(await bucketsFor(db, "sess-bad"), []);
    assert.ok(
      logs.every((m) => !m.includes("failed")),
      `the pass must not report a failure: ${logs.join(" | ")}`
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: a human-only session is never REWRITTEN, boot after boot", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-humanonly', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"cli","messages":[{"role":"human","timestamp":"${TS}"}],"tokenSeries":[]}`
    );
    await db.run(
      `INSERT INTO session_turn_bucket (session_id, ts, turn_kind, turn_count)
       VALUES ('sess-humanonly', $1, 'human', 1)`,
      TS
    );

    for (const pass of [1, 2]) {
      const logs: string[] = [];
      await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
        logs.push(m)
      );
      assert.equal(
        logs.length,
        0,
        `pass ${pass}: nothing to write, so nothing is written or logged`
      );
    }
    assert.deepEqual(
      await bucketsFor(db, "sess-humanonly"),
      [{ turn_kind: "human", turn_count: 1 }],
      "its existing human bucket is left exactly as it was"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: a populated series with NO token events is healed from $.messages", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-mixed', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"cli","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"}],"tokenSeries":[{"timestamp":"${ASSISTANT_TS}","model":"m","input":1,"output":1}]}`
    );

    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, () => {});

    assert.deepEqual(await bucketsFor(db, "sess-mixed"), [
      { turn_kind: "agent", turn_count: 1 },
    ]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

const MATERIALIZES_METADATA_RE = /SELECT\s+(?:s\.)?id,\s*(?:s\.)?metadata/i;

test("ISS-8259: metadata is read per chunk, never for every candidate at once", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    for (const n of [1, 2, 3]) {
      await db.run(
        `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
         VALUES ($1, 'completed', 'codex', $2, $2, $3)`,
        `sess-chunk-${n}`,
        TS,
        `{"entrypoint":"codex-tui","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"}],"tokenSeries":[]}`
      );
    }

    const reads: { sql: string; params: unknown[] }[] = [];
    const client = new Proxy(db.prisma.client, {
      get(target, prop, receiver) {
        if (prop !== "$queryRawUnsafe") {
          return Reflect.get(target, prop, receiver);
        }
        return (sql: string, ...params: unknown[]) => {
          reads.push({ sql, params });
          return target.$queryRawUnsafe(sql, ...params);
        };
      },
    });
    const recording = new Proxy(db.prisma, {
      get(target, prop, receiver) {
        if (prop === "client") {
          return client;
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await recomputeLegacyMessageAgentTurnBuckets(recording, () => {}, 1);

    const metadataReads = reads.filter((r) =>
      MATERIALIZES_METADATA_RE.test(r.sql)
    );
    assert.equal(metadataReads.length, 3, "one metadata read per chunk");
    for (const read of metadataReads) {
      assert.ok(
        read.params.length >= 1 && read.params.length <= 1,
        `metadata read must be restricted to its chunk, got ${read.params.length} id(s)`
      );
    }

    for (const n of [1, 2, 3]) {
      assert.deepEqual(await bucketsFor(db, `sess-chunk-${n}`), [
        { turn_kind: "agent", turn_count: 1 },
      ]);
    }
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: a session with synthesized token events is never selected", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-synth', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"cli","messages":[{"role":"assistant","timestamp":"${ASSISTANT_TS}"}],"tokenSeries":[]}`
    );
    await db.run(
      `INSERT INTO token_events
         (session_id, model, created_at, input_tokens, output_tokens,
          cache_read_tokens, cache_write_tokens)
       VALUES ('sess-synth', 'm', $1, 1, 1, 0, 0)`,
      ASSISTANT_TS
    );

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );
    assert.equal(logs.length, 0, "no selection, so no work and no log");
    assert.deepEqual(await bucketsFor(db, "sess-synth"), []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: a session with no messages at all is never selected", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-otel', 'completed', 'codex', $1, $1, $2)`,
      TS,
      '{"source":"codex_otel"}'
    );

    const logs: string[] = [];
    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, (m) =>
      logs.push(m)
    );
    assert.equal(logs.length, 0, "no selection, so no work and no log");
    assert.deepEqual(await bucketsFor(db, "sess-otel"), []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8259: the boot-maintenance chain WIRES the heal pass", () => {
  const source = parseTypeScriptFile(BOOT_MAINTENANCE_PATH);
  let imported = false;
  let called = false;
  forEachNode(source, (node) => {
    if (ts.isImportSpecifier(node) && node.name.text === HEAL_FN) {
      imported = true;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === HEAL_FN
    ) {
      called = true;
    }
  });
  assert.ok(imported, `${HEAL_FN} must be imported by boot-maintenance.ts`);
  assert.ok(
    called,
    `${HEAL_FN} must be CALLED in the boot chain — the derivation fix is inert on an existing install without it`
  );
});

test("ISS-8659: the legacy agent fallback skips a fork's replayed messages", async () => {
  const { db, dir } = await openTempDb();
  try {
    await db.whenBootMaintenanceSettled();
    await db.run("DELETE FROM session_turn_bucket");

    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
       VALUES ('sess-fork', 'completed', 'claude_code', $1, $1, $2)`,
      TS,
      `{"entrypoint":"cli","messages":[{"role":"assistant","timestamp":"${TS}","isForkReplayed":true},{"role":"assistant","timestamp":"${TS}","isForkReplayed":true},{"role":"assistant","timestamp":"${ASSISTANT_TS}"}],"tokenSeries":[]}`
    );

    await recomputeLegacyMessageAgentTurnBuckets(db.prisma, () => {});

    assert.deepEqual(await bucketsFor(db, "sess-fork"), [
      { turn_kind: "agent", turn_count: 1 },
    ]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
