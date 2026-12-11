import assert from "node:assert/strict";
import { test } from "vitest";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import {
  normalizeStoredTimestampFormats,
  ROW_HEAL_PAGE_SIZE,
} from "../src/main/database/timestamp-format-maintenance.js";
import { makeRecordingQueue, openTestPrisma } from "./prisma-test-utils.js";

const HEAL_NOW = "2026-06-23T00:00:00.000Z";

const CANONICAL = "2026-06-22T08:00:00.000Z";

const SEED_SESSION_SQL =
  "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision) VALUES ($1, 'active', $2, $2, $2, 1)";

const SEED_SPAN_SQL = `INSERT INTO codex_trace_span
  (trace_id, span_id, session_id, name, start_time, end_time, duration_ms,
   status, received_at)
  VALUES ($1, $2, $3, 'tool', $4, $5, 1000, 'ok', $6)`;

const SEED_USAGE_SQL =
  "INSERT INTO token_usage (session_id, model, created_at) VALUES ($1, $2, $3)";

function offsetFormAt(i: number): string {
  return `2026-06-22T05:${clockPartsAt(i)}-05:00`;
}

function canonicalFormAt(i: number): string {
  return `2026-06-22T10:${clockPartsAt(i)}.000Z`;
}

function clockPartsAt(i: number): string {
  const mm = String(Math.floor(i / 60)).padStart(2, "0");
  const ss = String(i % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

const SPAN_COUNT = ROW_HEAL_PAGE_SIZE + 1;

test("ISS-5491: distinct codex_trace_span.end_time values cost one write per PAGE, not one per value", async () => {
  const queue = makeRecordingQueue();
  const { db: store, prisma, close } = await openTestPrisma(queue);
  try {
    await store.query(SEED_SESSION_SQL, ["s-spans", CANONICAL]);
    for (let i = 0; i < SPAN_COUNT; i += 1) {
      await store.query(SEED_SPAN_SQL, [
        "t-1",
        `span-${i}`,
        "s-spans",
        CANONICAL,
        offsetFormAt(i),
        CANONICAL,
      ]);
    }
    assert.equal(isCanonicalUtcTimestamp(offsetFormAt(0)), false);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, SPAN_COUNT);
    assert.equal(
      queue.runs,
      2,
      `${SPAN_COUNT} distinct values spanning two pages must cost exactly two write-queue turns; the value-keyed path spent ${SPAN_COUNT}`
    );
    const spans = await prisma.client.$queryRawUnsafe<
      { span_id: string; start_time: string; end_time: string }[]
    >(
      "SELECT span_id, start_time, end_time FROM codex_trace_span ORDER BY span_id"
    );
    assert.equal(spans.length, SPAN_COUNT);
    for (const span of spans) {
      const i = Number(span.span_id.slice("span-".length));
      assert.equal(
        span.end_time,
        canonicalFormAt(i),
        `span-${i} keeps its own instant — a rowid-keyed rewrite must not smear one page's values together`
      );
      assert.equal(span.start_time, CANONICAL);
    }
  } finally {
    await close();
  }
});

test("ISS-5491: token_usage.created_at heals on rowid, and a converged column writes nothing", async () => {
  const queue = makeRecordingQueue();
  const { db: store, prisma, close } = await openTestPrisma(queue);
  try {
    await store.query(SEED_SESSION_SQL, ["s-usage", CANONICAL]);
    const models = ["m-0", "m-1", "m-2", "m-3", "m-4"];
    for (const [i, model] of models.entries()) {
      await store.query(SEED_USAGE_SQL, ["s-usage", model, offsetFormAt(i)]);
    }

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, models.length);
    assert.equal(queue.runs, 1);
    const rows = await prisma.client.$queryRawUnsafe<
      { model: string; created_at: string }[]
    >("SELECT model, created_at FROM token_usage ORDER BY model");
    for (const [i, row] of rows.entries()) {
      assert.equal(row.created_at, canonicalFormAt(i));
    }

    const owner = await prisma.client.$queryRawUnsafe<{ updated_at: string }[]>(
      "SELECT updated_at FROM sessions WHERE id = 's-usage'"
    );
    assert.equal(owner[0].updated_at, CANONICAL);

    const runsBefore = queue.runs;
    const second = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );
    assert.equal(second.rewritten, 0);
    assert.equal(queue.runs, runsBefore);
  } finally {
    await close();
  }
});

const START_TIME_SPAN_COUNT = 5;

test("ISS-5491: codex_trace_span.start_time heals on rowid too, despite its index", async () => {
  const queue = makeRecordingQueue();
  const { db: store, prisma, close } = await openTestPrisma(queue);
  try {
    await store.query(SEED_SESSION_SQL, ["s-starts", CANONICAL]);
    for (let i = 0; i < START_TIME_SPAN_COUNT; i += 1) {
      await store.query(SEED_SPAN_SQL, [
        "t-2",
        `span-${i}`,
        "s-starts",
        offsetFormAt(i),
        CANONICAL,
        CANONICAL,
      ]);
    }

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, START_TIME_SPAN_COUNT);
    assert.equal(
      queue.runs,
      1,
      `${START_TIME_SPAN_COUNT} distinct start_time values fitting one page must cost exactly one write-queue turn; the value-keyed path spends ${START_TIME_SPAN_COUNT}`
    );
    const spans = await prisma.client.$queryRawUnsafe<
      { span_id: string; start_time: string; end_time: string }[]
    >(
      "SELECT span_id, start_time, end_time FROM codex_trace_span ORDER BY span_id"
    );
    assert.equal(spans.length, START_TIME_SPAN_COUNT);
    for (const span of spans) {
      const i = Number(span.span_id.slice("span-".length));
      assert.equal(
        span.start_time,
        canonicalFormAt(i),
        `span-${i} keeps its own instant — a rowid-keyed rewrite must not smear one page's values together`
      );
      assert.equal(span.end_time, CANONICAL);
    }
  } finally {
    await close();
  }
});
