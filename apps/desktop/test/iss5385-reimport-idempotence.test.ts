import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import { parseRolloutFile } from "../src/main/collectors/codex/codex-parser.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession as makeSession } from "./normalized-session-test-utils.js";

type RawBaselineRow = {
  input_tokens: bigint | number;
  output_tokens: bigint | number;
  baseline_input: bigint | number;
  baseline_output: bigint | number;
};

type BaselineRow = {
  input_tokens: number;
  output_tokens: number;
  baseline_input: number;
  baseline_output: number;
};

const MODEL = "claude-sonnet-4-5";

async function readUsageRow(
  db: SqliteAgentDatabase,
  sessionId: string
): Promise<BaselineRow> {
  const rows = await db.prisma.client.$queryRawUnsafe<RawBaselineRow[]>(
    `SELECT input_tokens, output_tokens, baseline_input, baseline_output
       FROM token_usage WHERE session_id = $1 AND model = $2`,
    sessionId,
    MODEL
  );
  if (rows.length !== 1) {
    throw new Error(`expected exactly one token_usage row, got ${rows.length}`);
  }
  const row = rows[0];
  return {
    input_tokens: Number(row.input_tokens),
    output_tokens: Number(row.output_tokens),
    baseline_input: Number(row.baseline_input),
    baseline_output: Number(row.baseline_output),
  };
}

function sessionWith(sessionId: string, input: number, output: number) {
  return makeSession({
    sessionId,
    tokensByModel: {
      [MODEL]: { input, output, cacheRead: 0, cacheWrite: 0 },
    },
  });
}

const GOLDEN = path.join(
  import.meta.dirname,
  "../../../packages/golden-sessions"
);

async function importTwice(
  db: SqliteAgentDatabase,
  transcript: string,
  harness: "claude" | "codex"
): Promise<[Snapshot, Snapshot]> {
  const parse =
    harness === "claude"
      ? await parseClaudeFile(transcript, () => undefined)
      : await parseRolloutFile(transcript);
  if (!parse) {
    throw new Error(`parser returned null for ${transcript}`);
  }
  await db.importer.importSession(parse, harness);
  const first = await snapshotRows(db, parse.sessionId);
  await db.importer.importSession(parse, harness);
  const second = await snapshotRows(db, parse.sessionId);
  return [first, second];
}

const VOLATILE_COLUMNS = new Set(["updated_at"]);

type CanonicalRow = Record<string, unknown>;
type Snapshot = {
  usage: readonly CanonicalRow[];
  events: readonly CanonicalRow[];
};

function canonicalRows(rows: readonly CanonicalRow[]): CanonicalRow[] {
  return rows
    .map((row) =>
      Object.fromEntries(
        Object.keys(row)
          .sort()
          .filter((key) => !VOLATILE_COLUMNS.has(key))
          .map((key) => [
            key,
            typeof row[key] === "bigint" ? Number(row[key]) : row[key],
          ])
      )
    )
    .sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right))
    );
}

async function snapshotRows(
  db: SqliteAgentDatabase,
  sessionId: string
): Promise<Snapshot> {
  const usage = await db.prisma.client.$queryRawUnsafe<CanonicalRow[]>(
    "SELECT * FROM token_usage WHERE session_id = $1",
    sessionId
  );
  const events = await db.prisma.client.$queryRawUnsafe<CanonicalRow[]>(
    "SELECT * FROM token_events WHERE session_id = $1",
    sessionId
  );
  return { usage: canonicalRows(usage), events: canonicalRows(events) };
}

function fixtureVacuityReasons(snapshot: Snapshot): string[] {
  const reasons: string[] = [];
  if (snapshot.usage.length === 0) {
    reasons.push("no token_usage rows");
  }
  if (snapshot.events.length <= 1) {
    reasons.push(
      "fewer than two token_events rows, so comparing the SET is trivial"
    );
  }
  const columnTotal = (column: string): number =>
    snapshot.usage.reduce((sum, row) => sum + Number(row[column] ?? 0), 0);
  for (const column of SUBSTANTIVE_COLUMNS) {
    if (columnTotal(column) === 0) {
      reasons.push(
        `${column} is zero, so widening the comparison to it proves nothing`
      );
    }
  }
  return reasons;
}

const SUBSTANTIVE_COLUMNS = [
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "raw_input",
] as const;

test("re-import is idempotent on a real Claude transcript", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-reimport-claude-"));
  const db = await openTestDb(dir);

  try {
    const [first, second] = await importTwice(
      db,
      path.join(
        GOLDEN,
        "9c8cb01d-260b-485a-b4ae-d82a1b766178/raw/9c8cb01d-260b-485a-b4ae-d82a1b766178.jsonl"
      ),
      "claude"
    );

    assert.deepEqual(
      fixtureVacuityReasons(first),
      [],
      "the fixture must actually exercise the widened comparison"
    );
    assert.deepEqual(
      second,
      first,
      "a second import of the same bytes changes nothing"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("re-import is idempotent on a real Codex transcript", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-reimport-codex-"));
  const db = await openTestDb(dir);

  try {
    const [first, second] = await importTwice(
      db,
      path.join(
        GOLDEN,
        "5ab52e3a-c79b-7012-b470-86f90ed17d1c/raw/rollout-2026-05-21T12-08-05-5ab52e3a-c79b-7012-b470-86f90ed17d1c.jsonl"
      ),
      "codex"
    );

    assert.deepEqual(
      fixtureVacuityReasons(first),
      [],
      "the fixture must actually exercise the widened comparison"
    );
    assert.deepEqual(
      second,
      first,
      "a second import of the same bytes changes nothing"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("importer: a shrinking re-import leaves baseline_* at 0 — the delete-then-read defect", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-baseline-"));
  const db = await openTestDb(dir);

  try {
    await db.importer.importSession(
      sessionWith("compaction-1", 1_000_000, 40_000),
      "claude"
    );
    const before = await readUsageRow(db, "compaction-1");
    assert.equal(before.input_tokens, 1_000_000);
    assert.equal(
      before.baseline_input,
      0,
      "nothing to preserve on a first import"
    );

    await db.importer.importSession(
      sessionWith("compaction-1", 25_000, 900),
      "claude"
    );
    const after = await readUsageRow(db, "compaction-1");

    assert.equal(
      after.input_tokens,
      25_000,
      "current holds the post-compaction total"
    );
    assert.equal(after.output_tokens, 900);

    assert.equal(
      after.baseline_input,
      0,
      "OBSERVED: the pre-compaction total is NOT preserved — baseline_input stays 0"
    );
    assert.equal(after.baseline_output, 0);

    const effectiveInput = after.baseline_input + after.input_tokens;
    assert.equal(
      effectiveInput,
      25_000,
      "effective_total = baseline + current reports the remainder, not the lifetime"
    );
    assert.notEqual(
      effectiveInput,
      1_000_000,
      "the lifetime total the invariant promises is not recoverable"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("importer: a GROWING re-import is unaffected either way", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-baseline-grow-"));
  const db = await openTestDb(dir);

  try {
    await db.importer.importSession(
      sessionWith("grow-1", 10_000, 500),
      "claude"
    );
    await db.importer.importSession(
      sessionWith("grow-1", 30_000, 1500),
      "claude"
    );
    const row = await readUsageRow(db, "grow-1");

    assert.equal(row.input_tokens, 30_000);
    assert.equal(
      row.baseline_input,
      0,
      "a growing re-import correctly sets no baseline"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the mechanism WORKS when reached: the same shrink, without the importer's delete", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-baseline-direct-"));
  const db = await openTestDb(dir);

  try {
    const at = "2026-06-07T12:00:00.000Z";
    await db.tokenUsage.replace(
      "direct-1",
      MODEL,
      { input: 1_000_000, output: 40_000, cacheRead: 0, cacheWrite: 0 },
      at
    );
    await db.tokenUsage.replace(
      "direct-1",
      MODEL,
      { input: 25_000, output: 900, cacheRead: 0, cacheWrite: 0 },
      at
    );
    const row = await readUsageRow(db, "direct-1");

    assert.equal(
      row.input_tokens,
      25_000,
      "current still holds the post-compaction total"
    );
    assert.equal(
      row.baseline_input,
      1_000_000,
      "the pre-compaction total IS rolled into baseline when replace can read the prior row"
    );
    assert.equal(row.baseline_output, 40_000);
    assert.equal(
      row.baseline_input + row.input_tokens,
      1_025_000,
      "effective_total recovers the lifetime figure on this path"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("token_events is replaced wholesale per import, not accumulated across imports", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5385-events-"));
  const db = await openTestDb(dir);

  const seriesEntry = (minute: number, input: number) => ({
    timestamp: `2026-06-07T10:${String(minute).padStart(2, "0")}:00.000Z`,
    model: MODEL,
    input,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
  });

  const countEvents = async (sessionId: string): Promise<number> => {
    const rows = await db.prisma.client.$queryRawUnsafe<
      { n: bigint | number }[]
    >(
      "SELECT COUNT(*) AS n FROM token_events WHERE session_id = $1",
      sessionId
    );
    return Number(rows[0]?.n ?? 0);
  };

  try {
    await db.importer.importSession(
      makeSession({
        sessionId: "events-1",
        tokensByModel: {
          [MODEL]: { input: 5000, output: 50, cacheRead: 0, cacheWrite: 0 },
        },
        tokenSeries: [1, 2, 3, 4, 5].map((m) => seriesEntry(m, 1000)),
      }),
      "claude"
    );
    assert.equal(
      await countEvents("events-1"),
      5,
      "five per-request rows land"
    );

    await db.importer.importSession(
      makeSession({
        sessionId: "events-1",
        tokensByModel: {
          [MODEL]: { input: 1000, output: 10, cacheRead: 0, cacheWrite: 0 },
        },
        tokenSeries: [seriesEntry(5, 1000)],
      }),
      "claude"
    );

    assert.equal(
      await countEvents("events-1"),
      1,
      "the row set mirrors the current parse exactly — not 6, and not 5 retained"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
