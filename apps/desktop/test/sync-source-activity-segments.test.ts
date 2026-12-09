import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MAX_SYNCED_ACTIVITY_SEGMENTS } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

test("FEA-3568: attaches activitySegmentRows (wire shape, ordered by start) for a session with segments", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3568-segments-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('seg-1','completed')"
      );
      await db.run(
        `INSERT INTO session_activity_segments
           (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
         VALUES ('seg-b', 'seg-1', 'implement', 1000, 2000, 0.8, '["declared","structural"]', 4, 'FEA-3568', 'sub-1', 't1')`
      );
      await db.run(
        `INSERT INTO session_activity_segments
           (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
         VALUES ('seg-a', 'seg-1', 'plan', 0, 1000, 0.9, '["structural"]', 4, NULL, NULL, 't1')`
      );

      const [session] = await db.syncSource.loadSyncedSessions(
        ["seg-1"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");

      const rows = session.activitySegmentRows;
      assert.ok(rows, "activitySegmentRows emitted");
      assert.equal(rows.length, 2);
      assert.deepEqual(rows[0], {
        phase: "plan",
        startMs: 0,
        endMs: 1000,
        confidence: 0.9,
        evidenceLayers: ["structural"],
        version: 4,
        workItemRef: null,
        subagentId: null,
      });
      assert.deepEqual(rows[1], {
        phase: "implement",
        startMs: 1000,
        endMs: 2000,
        confidence: 0.8,
        evidenceLayers: ["declared", "structural"],
        version: 4,
        workItemRef: "FEA-3568",
        subagentId: "sub-1",
      });
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3568: omits activitySegmentRows for a session with no segments (honest fallback)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3568-nosegments-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('seg-empty','completed')"
      );
      const [session] = await db.syncSource.loadSyncedSessions(
        ["seg-empty"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      assert.equal(session.activitySegmentRows, undefined);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("FEA-3568: bounds the segment load PER SESSION so an over-large session cannot starve a co-hydrated session", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "fea3568-persession-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('seg-aaa','completed'), ('seg-bbb','completed')"
      );
      const bigCount = MAX_SYNCED_ACTIVITY_SEGMENTS + 300;
      const BATCH = 200;
      for (let start = 0; start < bigCount; start += BATCH) {
        const end = Math.min(start + BATCH, bigCount);
        const values: string[] = [];
        for (let i = start; i < end; i++) {
          values.push(
            `('a-${i}', 'seg-aaa', 'other', ${i * 10}, ${i * 10 + 10}, 1, '[]', 4, NULL, NULL, 't1')`
          );
        }
        await db.run(
          `INSERT INTO session_activity_segments
             (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
           VALUES ${values.join(",")}`
        );
      }
      await db.run(
        `INSERT INTO session_activity_segments
           (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
         VALUES
           ('b-0', 'seg-bbb', 'plan', 0, 1000, 0.9, '[]', 4, NULL, NULL, 't1'),
           ('b-1', 'seg-bbb', 'implement', 1000, 2000, 0.8, '[]', 4, NULL, NULL, 't1'),
           ('b-2', 'seg-bbb', 'review', 2000, 3000, 0.7, '[]', 4, NULL, NULL, 't1')`
      );

      const sessions = await db.syncSource.loadSyncedSessions(
        ["seg-aaa", "seg-bbb"],
        emptyAttributionCache()
      );
      const aaa = sessions.find((s) => s.externalSessionId === "seg-aaa");
      const bbb = sessions.find((s) => s.externalSessionId === "seg-bbb");
      assert.ok(aaa, "seg-aaa hydrated");
      assert.ok(bbb, "seg-bbb hydrated");
      assert.equal(
        aaa.activitySegmentRows?.length,
        bigCount,
        "the large session ships its FULL tiling (chunked downstream, not truncated here)"
      );
      assert.notEqual(
        aaa.activitySegmentRowsTruncated,
        true,
        "the sync-source no longer flags a large tiling partial (chunking replaces truncation)"
      );
      assert.equal(
        bbb.activitySegmentRows?.length,
        3,
        "the co-hydrated session keeps ALL of its segments (not starved by the large session)"
      );
      assert.notEqual(
        bbb.activitySegmentRowsTruncated,
        true,
        "the small co-hydrated session is NOT flagged partial"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4541: emits an over-wire-cap tiling IN FULL (no sync-source truncation, no partial flag)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4541-full-tiling-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status) VALUES ('seg-cap','completed')"
      );
      const rowCount = MAX_SYNCED_ACTIVITY_SEGMENTS + 1000;
      const BATCH = 200;
      for (let start = 0; start < rowCount; start += BATCH) {
        const end = Math.min(start + BATCH, rowCount);
        const values: string[] = [];
        for (let i = start; i < end; i++) {
          values.push(
            `('seg-${i}', 'seg-cap', 'other', ${i * 10}, ${i * 10 + 10}, 1, '[]', 4, NULL, NULL, 't1')`
          );
        }
        await db.run(
          `INSERT INTO session_activity_segments
             (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
           VALUES ${values.join(",")}`
        );
      }

      const [session] = await db.syncSource.loadSyncedSessions(
        ["seg-cap"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      const rows = session.activitySegmentRows;
      assert.ok(rows, "activitySegmentRows emitted");
      assert.equal(
        rows.length,
        rowCount,
        `expected the FULL tiling; got ${rows.length} of ${rowCount}`
      );
      assert.ok(
        rows.length > MAX_SYNCED_ACTIVITY_SEGMENTS,
        "the emitted tiling is not clamped to the wire row cap (it exceeds it)"
      );
      assert.notEqual(session.activitySegmentRowsTruncated, true);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-9865: a tiling past the paging threshold is keyset-paged and shipped in full", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4578-ceiling-omit-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-07-10T00:00:00.000Z",
    });
    try {
      await db.run(
        "INSERT INTO sessions (id, status, name) VALUES ('seg-ceiling','completed','ceiling-session')"
      );
      const rowCount = 50_000 + 1;
      const BATCH = 500;
      for (let start = 0; start < rowCount; start += BATCH) {
        const end = Math.min(start + BATCH, rowCount);
        const values: string[] = [];
        for (let i = start; i < end; i++) {
          values.push(
            `('seg-${i}', 'seg-ceiling', 'other', ${i * 10}, ${i * 10 + 10}, 1, '[]', 4, NULL, NULL, 't1')`
          );
        }
        await db.run(
          `INSERT INTO session_activity_segments
             (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
           VALUES ${values.join(",")}`
        );
      }

      const [session] = await db.syncSource.loadSyncedSessions(
        ["seg-ceiling"],
        emptyAttributionCache()
      );
      assert.ok(session, "session hydrated");
      const segmentRows = session.activitySegmentRows;
      assert.ok(
        segmentRows,
        "over-ceiling tiling must be present, not omitted"
      );
      assert.equal(
        segmentRows.length,
        rowCount,
        "the COMPLETE tiling ships via paged reads"
      );
      assert.notEqual(session.activitySegmentRowsTruncated, true);
      assert.equal(session.name, "ceiling-session");
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
