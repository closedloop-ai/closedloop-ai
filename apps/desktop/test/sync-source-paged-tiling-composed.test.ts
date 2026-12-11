import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import type { ActivitySegmentReadBounds } from "../src/main/database/sync-source-bounded-reads.js";
import { ACTIVITY_SEGMENT_SYNC_MAX_ROWS } from "../src/main/database/sync-source-bounded-reads.js";
import { settleSelfContinuedDrain } from "./agent-session-sync-service-fixtures.js";

const SESSION_ID = "paged-tiling-composed";
const COMPUTE_TARGET_ID = "compute-target-iss9865-composed";
const SEGMENT_COUNT = ACTIVITY_SEGMENT_SYNC_MAX_ROWS + 1;
const SEED_BATCH = 500;

test("ISS-9865: a >50K SQLite tiling reaches the accepted POSTs whole and exactly once", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9865-composed-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-09-11T00:00:00.000Z",
    });
    try {
      await db.run(
        `INSERT INTO sessions (id, status, name, updated_at)
         VALUES ('${SESSION_ID}','completed','paged tiling','2026-09-11T00:00:00.000Z')`
      );
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, summary, data, created_at)
         VALUES ('${SESSION_ID}-evt', '${SESSION_ID}', 'PostToolUse', 'Bash', 'ran', '{}', '2026-09-11T00:00:00.000Z')`
      );
      for (let start = 0; start < SEGMENT_COUNT; start += SEED_BATCH) {
        const end = Math.min(start + SEED_BATCH, SEGMENT_COUNT);
        const values: string[] = [];
        for (let i = start; i < end; i++) {
          values.push(
            `('seg-${i}', '${SESSION_ID}', 'other', ${i * 10}, ${i * 10 + 10}, 1, '[]', 4, NULL, NULL, 't1')`
          );
        }
        await db.run(
          `INSERT INTO session_activity_segments
             (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
           VALUES ${values.join(",")}`
        );
      }

      const posted: AgentSessionSyncTransportPayload[] = [];
      const service = new AgentSessionSyncService({
        isHttpReady: () => true,
        getSource: () => db.syncSource,
        getSyncComputeTargetId: () => COMPUTE_TARGET_ID,
        isSyncActivityChunkingSupported: () => true,
        sendBatch: (batch) => {
          posted.push(batch);
          return Promise.resolve({ accepted: true as const });
        },
      });
      service.start();
      try {
        await settleSelfContinuedDrain(service);
      } finally {
        service.stop();
      }

      const deliveredStartMs: number[] = [];
      for (const batch of posted) {
        for (const session of batch.sessions) {
          if (session.externalSessionId !== SESSION_ID) {
            continue;
          }
          for (const row of session.activitySegmentRows ?? []) {
            deliveredStartMs.push(row.startMs);
          }
        }
      }

      assert.equal(
        new Set(deliveredStartMs).size,
        SEGMENT_COUNT,
        `every one of the ${SEGMENT_COUNT} segments must reach an accepted POST`
      );
      assert.equal(
        deliveredStartMs.length,
        SEGMENT_COUNT,
        "and exactly once — a repeated page would make this exceed the set size"
      );
      assert.ok(
        posted.length > 1,
        `the tiling must cross as multiple parts; got ${posted.length} POST(s)`
      );
      for (const batch of posted) {
        for (const session of batch.sessions) {
          assert.notEqual(
            session.activitySegmentRowsStripped,
            true,
            "a tiling the lane actually delivered must not be marked stripped"
          );
        }
      }
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const SEEDED_BOUNDS: ActivitySegmentReadBounds = {
  pagingThreshold: 4,
  pageSize: 3,
  absoluteCeiling: 9,
};
const REFUSED_SESSION = "paged-tiling-refused";

test("ISS-9865: a tiling PAST the ceiling ships stripped and OWED, not as a complete sync", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9865-refused-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-09-11T00:00:00.000Z",
    });
    try {
      await db.run(
        `INSERT INTO sessions (id, status, name, updated_at)
         VALUES ('${REFUSED_SESSION}','completed','refused tiling','2026-09-11T00:00:00.000Z')`
      );
      await db.run(
        `INSERT INTO events (id, session_id, event_type, tool_name, summary, data, created_at)
         VALUES ('${REFUSED_SESSION}-evt', '${REFUSED_SESSION}', 'PostToolUse', 'Bash', 'ran', '{}', '2026-09-11T00:00:00.000Z')`
      );
      const refusedCount = SEEDED_BOUNDS.absoluteCeiling + 1;
      const values: string[] = [];
      for (let i = 0; i < refusedCount; i++) {
        values.push(
          `('rseg-${i}', '${REFUSED_SESSION}', 'other', ${i * 10}, ${i * 10 + 10}, 1, '[]', 4, NULL, NULL, 't1')`
        );
      }
      await db.run(
        `INSERT INTO session_activity_segments
           (id, session_id, phase, start_ms, end_ms, confidence, evidence_layers, version, work_item_ref, subagent_id, observed_at)
         VALUES ${values.join(",")}`
      );

      const posted: AgentSessionSyncTransportPayload[] = [];
      const source = createSqliteSessionSyncSource(
        db.prisma,
        () => {},
        SEEDED_BOUNDS
      );
      const service = new AgentSessionSyncService({
        isHttpReady: () => true,
        getSource: () => source,
        getSyncComputeTargetId: () => COMPUTE_TARGET_ID,
        isSyncActivityChunkingSupported: () => true,
        sendBatch: (batch) => {
          posted.push(batch);
          return Promise.resolve({ accepted: true as const });
        },
      });
      service.start();
      try {
        await settleSelfContinuedDrain(service);
      } finally {
        service.stop();
      }

      const delivered = posted.flatMap((batch) =>
        batch.sessions.filter(
          (session) => session.externalSessionId === REFUSED_SESSION
        )
      );
      assert.ok(
        delivered.length > 0,
        "the REST of the session must still sync — a refused tiling is not a refused session"
      );
      for (const session of delivered) {
        assert.equal(
          session.activitySegmentRowsStripped,
          true,
          "every part of a refused delivery must declare the strip"
        );
        assert.equal(
          session.activitySegmentRows,
          undefined,
          "a refused tiling ships no rows at all — not a prefix, not an empty array"
        );
      }
      const owed = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<{ session_id: string }[]>(
          "SELECT session_id FROM activity_tiling_repair_owed"
        )
      );
      assert.deepEqual(
        owed.map((row) => row.session_id),
        [REFUSED_SESSION],
        "the refused tiling is recorded OWED, not acknowledged as delivered"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
