import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-08-22T12:00:00.000Z";
const SESSION = "sess-repeated-shrink";
const MODEL = "claude-opus-4-5";

type Derivation = { input: number; output: number };

async function openTempDb(): Promise<{ db: SqliteDb; dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss7515-shrink-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  return { db, dir };
}

async function insertSession(db: SqliteDb): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, harness, started_at, updated_at)
     VALUES ($1, $2, $3, $4, $5)`,
    SESSION,
    "completed",
    "claude_code",
    "2026-08-20T08:00:00.000Z",
    NOW
  );
}

async function derive(db: SqliteDb, counts: Derivation): Promise<void> {
  await db.tokenUsage.replace(
    SESSION,
    MODEL,
    { input: counts.input, output: counts.output, cacheRead: 0, cacheWrite: 0 },
    NOW
  );
}

type StoredRow = {
  input: number;
  baselineInput: number;
  output: number;
  baselineOutput: number;
};

async function readRow(db: SqliteDb): Promise<StoredRow> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    {
      input_tokens: bigint | number;
      baseline_input: bigint | number;
      output_tokens: bigint | number;
      baseline_output: bigint | number;
    }[]
  >(
    `SELECT input_tokens, baseline_input, output_tokens, baseline_output
       FROM token_usage WHERE session_id = $1 AND model = $2`,
    SESSION,
    MODEL
  );
  const row = rows[0];
  if (!row) {
    throw new Error("expected a token_usage row for the driven session/model");
  }
  return {
    input: Number(row.input_tokens),
    baselineInput: Number(row.baseline_input),
    output: Number(row.output_tokens),
    baselineOutput: Number(row.baseline_output),
  };
}

test("ISS-7515: a growing transcript never accumulates a baseline", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db);
    await derive(db, { input: 100, output: 10 });
    await derive(db, { input: 150, output: 20 });
    await derive(db, { input: 220, output: 33 });

    const row = await readRow(db);
    assert.equal(row.input, 220);
    assert.equal(row.output, 33);
    assert.equal(row.baselineInput, 0);
    assert.equal(row.baselineOutput, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7515: four compaction cycles accumulate the baseline exactly once each", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db);
    const sequence: Derivation[] = [
      { input: 100, output: 10 },
      { input: 20, output: 2 },
      { input: 45, output: 5 },
      { input: 7, output: 1 },
      { input: 30, output: 4 },
      { input: 4, output: 1 },
      { input: 12, output: 3 },
      { input: 3, output: 1 },
    ];
    for (const step of sequence) {
      await derive(db, step);
    }

    const row = await readRow(db);
    assert.equal(row.input, 3);
    assert.equal(row.baselineInput, 187);
    assert.equal(row.input + row.baselineInput, 190);
    assert.ok(
      row.input + row.baselineInput <= 190,
      `effective input compounded to ${row.input + row.baselineInput}, expected 190`
    );
    assert.equal(row.output, 1);
    assert.equal(row.baselineOutput, 22);
    assert.equal(row.output + row.baselineOutput, 23);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7515: re-writing the same post-compaction totals is idempotent", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db);
    await derive(db, { input: 100, output: 10 });
    await derive(db, { input: 20, output: 2 });
    const afterFirstShrink = await readRow(db);
    assert.equal(afterFirstShrink.baselineInput, 100);

    for (let i = 0; i < 5; i += 1) {
      await derive(db, { input: 20, output: 2 });
    }

    const row = await readRow(db);
    assert.equal(row.input, 20);
    assert.equal(row.baselineInput, 100);
    assert.equal(row.baselineOutput, 10);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7515: an oscillating derivation compounds by the full pre-shrink total each cycle", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db);
    await derive(db, { input: 100, output: 10 });

    for (let i = 0; i < 3; i += 1) {
      await derive(db, { input: 30, output: 3 });
      await derive(db, { input: 100, output: 10 });
    }

    const row = await readRow(db);
    assert.equal(row.input, 100);
    assert.equal(row.baselineInput, 300);
    assert.equal(row.input + row.baselineInput, 400);
    assert.notEqual(row.input + row.baselineInput, 100);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-7515: an all-zero re-derivation neither clears nor rolls the stored totals", async () => {
  const { db, dir } = await openTempDb();
  try {
    await insertSession(db);
    await derive(db, { input: 100, output: 10 });
    await derive(db, { input: 0, output: 0 });

    const row = await readRow(db);
    assert.equal(row.input, 100);
    assert.equal(row.output, 10);
    assert.equal(row.baselineInput, 0);
    assert.equal(row.baselineOutput, 0);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
