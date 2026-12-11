import assert from "node:assert/strict";
import { test } from "vitest";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import {
  ACTIVITY_SEGMENT_PAGE_SIZE,
  ACTIVITY_SEGMENT_SYNC_MAX_ROWS,
  selectBoundedActivitySegments,
  selectEventRows,
} from "../src/main/database/sync-source-bounded-reads.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const OVER_CEILING_SEGMENTS = ACTIVITY_SEGMENT_SYNC_MAX_ROWS + 1;
const SMALL_SESSION_SEGMENTS = 3;

const BATCHED_SEGMENT_STATEMENTS = 2;
const AT_CEILING_SEGMENTS = ACTIVITY_SEGMENT_SYNC_MAX_ROWS;
const AGGREGATE_OPCODES = new Set([
  "AggFinal",
  "AggInverse",
  "AggStep",
  "AggStep1",
  "AggValue",
  "Count",
]);
const SEGMENT_INDEX_SEEK_RE =
  /SEARCH \w+ USING (?:COVERING )?INDEX idx_session_activity_segments_session_start/;
const PAGED_SEGMENT_SELECT_RE = /^SELECT `main`\.`session_activity_segments`/;
const SEGMENT_SCAN_RE = /\bSCAN session_activity_segments\b/;
const BOUNDED_EVENT_STATEMENTS = 1;

function segmentSeedSql(sessionId: string, count: number): string {
  return `
    INSERT INTO session_activity_segments
      (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
    WITH RECURSIVE seq(i) AS (
      SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i < ${count - 1}
    )
    SELECT
      '${sessionId}-seg-' || i, '${sessionId}', 'implement',
      i * 10, i * 10 + 5, 0.9, '["structural"]', 4, NULL, NULL, 'observed'
    FROM seq`;
}

function eventSeedSql(sessionId: string, count: number): string {
  return `
    INSERT INTO events (id, session_id, event_type, tool_name, summary, data, created_at)
    WITH RECURSIVE seq(i) AS (
      SELECT 0 UNION ALL SELECT i + 1 FROM seq WHERE i < ${count - 1}
    )
    SELECT
      '${sessionId}-evt-' || i, '${sessionId}', 'PostToolUse', 'Bash', 'summary', '{}',
      '2026-09-01T00:00:' || SUBSTR('0' || i, -2) || '.000Z'
    FROM seq`;
}

function sessionIds(prefix: string, count: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    ids.push(`${prefix}-${String(i).padStart(4, "0")}`);
  }
  return ids;
}

function countBySessionId<T extends { sessionId: string }>(
  rows: T[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    counts.set(row.sessionId, (counts.get(row.sessionId) ?? 0) + 1);
  }
  return counts;
}

test("ISS-9117: a session over the segment ceiling keeps its own bound and does not consume another session's segments", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO sessions (id, status) VALUES ('seg-a','inactive'), ('seg-b','inactive')"
      )
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(segmentSeedSql("seg-a", OVER_CEILING_SEGMENTS))
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(segmentSeedSql("seg-b", SMALL_SESSION_SEGMENTS))
    );

    const { rows } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ["seg-a", "seg-b"])
    );

    const counts = countBySessionId(rows);
    assert.equal(
      counts.get("seg-a"),
      OVER_CEILING_SEGMENTS,
      "the over-ceiling session reads its entire tiling via paged reads"
    );
    assert.equal(
      counts.get("seg-b"),
      SMALL_SESSION_SEGMENTS,
      "the second session keeps every segment it has — a batch-total bound would starve it"
    );
    const first = rows.find((row) => row.sessionId === "seg-b");
    assert.equal(first?.startMs, 0n);
  } finally {
    await close();
  }
});

test("ISS-9117: the segment read costs the same two statements at 20 ids and at 200", async () => {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    const ids = sessionIds("wide", 200);
    for (const id of ids) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES (?, 'inactive')",
          id
        )
      );
      await prisma.write((client) =>
        client.$executeRawUnsafe(segmentSeedSql(id, SMALL_SESSION_SEGMENTS))
      );
    }

    captured.length = 0;
    const { rows: narrow } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ids.slice(0, 20))
    );
    const narrowStatements = captured.length;
    captured.length = 0;
    const { rows: wide } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ids)
    );
    const wideStatements = captured.length;

    assert.equal(narrowStatements, BATCHED_SEGMENT_STATEMENTS);
    assert.equal(
      wideStatements,
      BATCHED_SEGMENT_STATEMENTS,
      "a 10x wider batch must not cost 10x the statements"
    );
    assert.equal(narrow.length, 20 * SMALL_SESSION_SEGMENTS);
    assert.equal(wide.length, 200 * SMALL_SESSION_SEGMENTS);
    const counts = countBySessionId(wide);
    assert.equal(counts.size, 200, "every session in the batch is represented");
    for (const id of ids) {
      assert.equal(
        counts.get(id),
        SMALL_SESSION_SEGMENTS,
        `${id} kept its full tiling`
      );
    }
  } finally {
    await close();
  }
});

test("ISS-9117: the only production caller that caps the event read passes ONE session id", async () => {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    for (const id of ["detail-a", "detail-b"]) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES (?, 'inactive')",
          id
        )
      );
      await prisma.write((client) =>
        client.$executeRawUnsafe(eventSeedSql(id, 9))
      );
    }

    captured.length = 0;
    const detail = await getSharedAgentSessionDetail(
      createSqliteSessionSyncSource(prisma),
      "detail-a"
    );
    const cappedEventReads = captured.filter(
      (statement) =>
        statement.sql.includes("FROM events") && statement.sql.includes("LIMIT")
    );

    assert.ok(detail, "the detail read resolved its session");
    assert.equal(
      cappedEventReads.length,
      BOUNDED_EVENT_STATEMENTS,
      "a capped hydration must cover exactly one session"
    );
    for (const statement of cappedEventReads) {
      assert.equal(
        statement.args.length,
        1,
        "the capped read binds exactly one session id"
      );
    }
  } finally {
    await close();
  }
});

test("ISS-9117: a capped multi-id read still bounds EACH session, never the batch total", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const ids = ["evt-a", "evt-b", "evt-c"];
    for (const id of ids) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO sessions (id, status) VALUES (?, 'inactive')",
          id
        )
      );
      await prisma.write((client) =>
        client.$executeRawUnsafe(eventSeedSql(id, 9))
      );
    }

    const rows = await prisma.read((reader) =>
      selectEventRows(reader, ids, "data", 2)
    );

    const counts = new Map<string, number>();
    for (const row of rows) {
      counts.set(row.session_id, (counts.get(row.session_id) ?? 0) + 1);
    }
    for (const id of ids) {
      assert.equal(counts.get(id), 3, `${id} reads its own cap + 1`);
    }
    const firstOfB = rows.find((row) => row.session_id === "evt-b");
    assert.equal(firstOfB?.id, "evt-b-evt-0");
  } finally {
    await close();
  }
});

test("ISS-9117: the overflow classification is a bounded sentinel, not a count over the whole tiling", async () => {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO sessions (id, status) VALUES ('sentinel-a','inactive')"
      )
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        segmentSeedSql("sentinel-a", SMALL_SESSION_SEGMENTS)
      )
    );

    captured.length = 0;
    await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ["sentinel-a"])
    );
    const [classification] = captured;
    assert.ok(classification, "the read issued a classification statement");

    const plan = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ detail: string }[]>(
        `EXPLAIN QUERY PLAN ${classification.sql}`,
        ...classification.args
      )
    );
    const planText = plan.map((row) => row.detail).join("\n");
    assert.match(
      planText,
      SEGMENT_INDEX_SEEK_RE,
      "the sentinel seeks the (session_id, start_ms) index once per id"
    );
    assert.doesNotMatch(
      planText,
      SEGMENT_SCAN_RE,
      "classifying must never walk the segments table"
    );

    const bytecode = await prisma.read((reader) =>
      reader.$queryRawUnsafe<{ opcode: string }[]>(
        `EXPLAIN ${classification.sql}`,
        ...classification.args
      )
    );
    const aggregates = bytecode
      .map((row) => row.opcode)
      .filter((opcode) => AGGREGATE_OPCODES.has(opcode));
    assert.deepEqual(
      aggregates,
      [],
      "the sentinel asks whether a row EXISTS past the ceiling; it must not aggregate"
    );
  } finally {
    await close();
  }
});

test("ISS-9117: the ceiling boundary decides which read a session gets, not just how many rows it keeps", async () => {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO sessions (id, status) VALUES ('edge-small','inactive'), ('edge-at','inactive'), ('edge-over','inactive')"
      )
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        segmentSeedSql("edge-small", SMALL_SESSION_SEGMENTS)
      )
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(segmentSeedSql("edge-at", AT_CEILING_SEGMENTS))
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        segmentSeedSql("edge-over", OVER_CEILING_SEGMENTS)
      )
    );

    captured.length = 0;
    const { rows } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, [
        "edge-small",
        "edge-at",
        "edge-over",
      ])
    );

    const counts = countBySessionId(rows);
    assert.equal(
      counts.get("edge-small"),
      SMALL_SESSION_SEGMENTS,
      "the anchor session keeps its whole tiling"
    );
    assert.equal(
      counts.get("edge-at"),
      AT_CEILING_SEGMENTS,
      "a session exactly AT the ceiling keeps every segment"
    );
    assert.equal(
      counts.get("edge-over"),
      OVER_CEILING_SEGMENTS,
      "the over-ceiling session loads its entire tiling via keyset paging"
    );
    const segmentSelects = captured.filter((statement) =>
      PAGED_SEGMENT_SELECT_RE.test(String(statement.sql))
    );
    assert.equal(
      segmentSelects.length,
      1 + Math.ceil(OVER_CEILING_SEGMENTS / ACTIVITY_SEGMENT_PAGE_SIZE),
      "only the over-ceiling session buys paged reads, one findMany per page"
    );
  } finally {
    await close();
  }
});

test("ISS-9865: duplicate startMs values spanning a page boundary lose no rows", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO sessions (id, status) VALUES ('dup-start','inactive')"
      )
    );
    const total = ACTIVITY_SEGMENT_PAGE_SIZE + 10;
    const sharedStartMs = 999_999;
    const values: string[] = [];
    for (let i = 0; i < total; i++) {
      const startMs =
        i < ACTIVITY_SEGMENT_PAGE_SIZE - 20 ? i * 10 : sharedStartMs;
      values.push(
        `('dup-${String(i).padStart(6, "0")}', 'dup-start', 'implement', ${startMs}, ${startMs + 5}, 0.9, '["structural"]', 4, NULL, NULL, 'observed')`
      );
    }
    for (let i = 0; i < values.length; i += 500) {
      const chunk = values.slice(i, i + 500);
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO session_activity_segments
             (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
           VALUES ${chunk.join(",")}`
        )
      );
    }

    const { rows } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ["dup-start"])
    );

    assert.equal(
      rows.length,
      total,
      `all ${total} segments must be returned even when startMs values span a page boundary`
    );
  } finally {
    await close();
  }
});

const TINY_BOUNDS = {
  pagingThreshold: 4,
  pageSize: 3,
  absoluteCeiling: 9,
};

test("ISS-9865: a tiling PAST the absolute ceiling is refused, and the read retains none of it", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    for (const [id, count] of [
      ["ceil-at", TINY_BOUNDS.absoluteCeiling],
      ["ceil-over", TINY_BOUNDS.absoluteCeiling + 1],
    ] as const) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO sessions (id, status) VALUES ('${id}','inactive')`
        )
      );
      await prisma.write((client) =>
        client.$executeRawUnsafe(segmentSeedSql(id, count))
      );
    }

    const { rows, overflowedSessionIds } = await prisma.read((reader) =>
      selectBoundedActivitySegments(
        reader,
        ["ceil-at", "ceil-over"],
        TINY_BOUNDS
      )
    );

    assert.equal(
      overflowedSessionIds.has("ceil-at"),
      false,
      "a tiling exactly AT the ceiling is complete, not overflow"
    );
    assert.equal(
      countBySessionId(rows).get("ceil-at"),
      TINY_BOUNDS.absoluteCeiling,
      "the at-ceiling tiling ships whole"
    );

    assert.equal(
      overflowedSessionIds.has("ceil-over"),
      true,
      "one row past the ceiling is a refusal the read REPORTS"
    );
    assert.equal(
      countBySessionId(rows).get("ceil-over"),
      undefined,
      "a refused tiling contributes no rows to carry downstream"
    );
  } finally {
    await close();
  }
});

test("ISS-9865: the refusal probe never reads a whole page past the ceiling", async () => {
  const captured: CapturedStatement[] = [];
  const { prisma, close } = await openTestPrisma(undefined, {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        "INSERT INTO sessions (id, status) VALUES ('probe','inactive')"
      )
    );
    await prisma.write((client) =>
      client.$executeRawUnsafe(segmentSeedSql("probe", 12))
    );

    captured.length = 0;
    const { overflowedSessionIds } = await prisma.read((reader) =>
      selectBoundedActivitySegments(reader, ["probe"], TINY_BOUNDS)
    );

    assert.equal(overflowedSessionIds.has("probe"), true);
    const pagedStatements = captured.filter((statement) =>
      PAGED_SEGMENT_SELECT_RE.test(String(statement.sql))
    );
    assert.equal(
      pagedStatements.length,
      Math.ceil(TINY_BOUNDS.absoluteCeiling / TINY_BOUNDS.pageSize) + 1,
      "overflow is proven by a bounded probe, not by reading another full page"
    );
  } finally {
    await close();
  }
});
