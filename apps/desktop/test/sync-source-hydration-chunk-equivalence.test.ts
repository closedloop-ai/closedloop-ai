import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  planSyncedSessionHydration,
  SYNCED_SESSION_HYDRATE_CHUNK_SIZE,
} from "../src/main/database/synced-session-hydration-plan.js";

const HALF_BUDGET_METADATA_CHARS = 5_000_000;
const HEAVY_EVENT_DATA_CHARS = 450_000;
const PAYLOAD_EVENT_ROWS = 20;

function emptyAttributionCache() {
  return {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  };
}

function normalize(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_key, inner) =>
      typeof inner === "bigint" ? Number(inner) : inner
    )
  );
}

const SESSION_IDS = ["s-empty", "s-single", "s-many"] as const;

test("ISS-6105: a batched hydration equals the per-session hydrations it replaces", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6105-chunk-equiv-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-12T00:00:00.000Z",
    });
    try {
      await db.run(
        `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
         VALUES
           ('s-empty','inactive','claude','2026-08-12T00:00:00.000Z','2026-08-12T00:03:00.000Z', NULL),
           ('s-single','inactive','claude','2026-08-12T00:01:00.000Z','2026-08-12T00:04:00.000Z','{"a":1}'),
           ('s-many','active','codex','2026-08-12T00:02:00.000Z','2026-08-12T00:05:00.000Z','{"b":[1,2,3]}')`
      );
      await db.run(
        `INSERT INTO agents (id, session_id, name, type, status, started_at)
         VALUES
           ('a-single','s-single','solo','main','completed','2026-08-12T00:01:01.000Z'),
           ('a-many-1','s-many','one','main','completed','2026-08-12T00:02:01.000Z'),
           ('a-many-2','s-many','two','subagent','running','2026-08-12T00:02:02.000Z')`
      );
      await db.run(
        `INSERT INTO events (id, session_id, agent_id, event_type, tool_name, summary, data, created_at)
         VALUES
           ('e-single','s-single','a-single','PostToolUse','Read','r','{"k":1}','2026-08-12T00:01:02.000Z'),
           ('e-many-1','s-many','a-many-1','PostToolUse','Edit','e1','{"k":2}','2026-08-12T00:02:03.000Z'),
           ('e-many-2','s-many','a-many-2','PostToolUse','Bash','e2','{"k":3}','2026-08-12T00:02:04.000Z'),
           ('e-many-3','s-many','a-many-1','UserPromptSubmit',NULL,'p',NULL,'2026-08-12T00:02:05.000Z')`
      );
      await db.run(
        `INSERT INTO token_events
           (session_id, model, created_at, input_tokens, output_tokens, transport_id)
         VALUES
           ('s-single','sonnet','2026-08-12T00:01:03.000Z',10,20,'tr-1'),
           ('s-many','sonnet','2026-08-12T00:02:06.000Z',30,40,'tr-2'),
           ('s-many','opus','2026-08-12T00:02:07.000Z',50,60,'tr-3')`
      );

      const batched = await db.syncSource.loadSyncedSessions(
        [...SESSION_IDS],
        emptyAttributionCache()
      );

      const perSession: (typeof batched)[number][] = [];
      for (const id of SESSION_IDS) {
        const [session] = await db.syncSource.loadSyncedSessions(
          [id],
          emptyAttributionCache()
        );
        assert.ok(session, `${id} hydrated on its own`);
        perSession.push(session);
      }

      assert.equal(
        batched.length,
        SESSION_IDS.length,
        "the batch returns every session it was asked for — a chunk boundary must never drop one"
      );
      assert.deepEqual(
        batched.map((session) => session.externalSessionId),
        [...SESSION_IDS],
        "the batch preserves the caller's id order across chunk boundaries"
      );
      assert.deepEqual(
        normalize(batched),
        normalize(perSession),
        "every projected field of every session is identical whether it was hydrated with its siblings or alone"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6105: a hydration for ids that do not exist returns nothing rather than throwing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6105-chunk-absent-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-12T00:00:00.000Z",
    });
    try {
      const loaded = await db.syncSource.loadSyncedSessions(
        ["missing-a", "missing-b"],
        emptyAttributionCache()
      );
      assert.deepEqual(loaded, []);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6105: a hydration that spans MORE THAN ONE real chunk still returns every session, in order", async () => {
  const sessionCount = SYNCED_SESSION_HYDRATE_CHUNK_SIZE + 1;
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6105-multi-chunk-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-12T00:00:00.000Z",
    });
    try {
      const ids = Array.from(
        { length: sessionCount },
        (_, i) => `bulk-${String(i).padStart(4, "0")}`
      );
      const values = ids
        .map(
          (id, i) =>
            `('${id}','inactive','claude','2026-08-12T00:00:00.000Z','2026-08-12T00:00:${String(
              i % 60
            ).padStart(2, "0")}.000Z')`
        )
        .join(",");
      await db.run(
        `INSERT INTO sessions (id, status, harness, started_at, updated_at) VALUES ${values}`
      );

      const loaded = await db.syncSource.loadSyncedSessions(
        ids,
        emptyAttributionCache()
      );

      assert.equal(
        loaded.length,
        sessionCount,
        "a multi-chunk hydration returns every session — a boundary must never truncate the result"
      );
      assert.deepEqual(
        loaded.map((session) => session.externalSessionId),
        ids,
        "chunk concatenation preserves the caller's id order end to end"
      );
      assert.equal(
        new Set(loaded.map((session) => session.externalSessionId)).size,
        sessionCount,
        "no session is emitted twice across chunk boundaries"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function paddedJson(chars: number): string {
  return `{"pad":"${"x".repeat(Math.max(0, chars - 11))}"}`;
}

test("ISS-6105: two sessions that each fit alone but not together are split by the BYTE budget", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6105-byte-split-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-12T00:00:00.000Z",
    });
    try {
      const metadata = paddedJson(HALF_BUDGET_METADATA_CHARS);
      for (const id of ["heavy-a", "heavy-b"]) {
        await db.run(
          `INSERT INTO sessions (id, status, harness, started_at, updated_at, metadata)
           VALUES (?, 'inactive', 'claude', '2026-08-12T00:00:00.000Z', '2026-08-12T00:00:01.000Z', ?)`,
          id,
          metadata
        );
      }

      const degrades: string[] = [];
      const options = { omitEventData: true };
      const both = await planSyncedSessionHydration(
        db.prisma,
        ["heavy-a", "heavy-b"],
        options,
        (message) => degrades.push(message)
      );

      assert.equal(
        degrades.length,
        0,
        `the sizing read must actually answer — a degrade here would fall back to fixed chunking and fake the result (got: ${degrades.join(" | ")})`
      );
      assert.deepEqual(
        both,
        [["heavy-a"], ["heavy-b"]],
        "two sessions that cannot share the budget must be planned as two chunks"
      );

      for (const id of ["heavy-a", "heavy-b"]) {
        assert.deepEqual(
          await planSyncedSessionHydration(
            db.prisma,
            [id],
            options,
            (message) => degrades.push(message)
          ),
          [[id]],
          `${id} fits a chunk on its own — the split above is the budget, not an oversized single session`
        );
      }
      assert.equal(
        degrades.length,
        0,
        `no later plan degraded either (got: ${degrades.join(" | ")})`
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6105: equal event-row counts with different payload sizes chunk differently", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6105-payload-split-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  try {
    const db = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => "2026-08-12T00:00:00.000Z",
    });
    try {
      await db.run(
        `INSERT INTO sessions (id, status, harness, started_at, updated_at)
         VALUES
           ('light','inactive','claude','2026-08-12T00:00:00.000Z','2026-08-12T00:00:01.000Z'),
           ('heavy','inactive','claude','2026-08-12T00:00:00.000Z','2026-08-12T00:00:02.000Z')`
      );
      const lightData = paddedJson(100);
      const heavyData = paddedJson(HEAVY_EVENT_DATA_CHARS);
      for (let i = 0; i < PAYLOAD_EVENT_ROWS; i++) {
        await db.run(
          `INSERT INTO events (id, session_id, event_type, data, created_at)
           VALUES (?, 'light', 'PostToolUse', ?, '2026-08-12T00:00:03.000Z'),
                  (?, 'heavy', 'PostToolUse', ?, '2026-08-12T00:00:03.000Z')`,
          `e-light-${i}`,
          lightData,
          `e-heavy-${i}`,
          heavyData
        );
      }

      const degrades: string[] = [];
      const chunks = await planSyncedSessionHydration(
        db.prisma,
        ["light", "heavy"],
        undefined,
        (message) => degrades.push(message)
      );

      assert.equal(
        degrades.length,
        0,
        `the sizing read must actually answer (got: ${degrades.join(" | ")})`
      );
      assert.deepEqual(
        chunks,
        [["light"], ["heavy"]],
        "the payload-heavy session is over budget on its own and must not be packed with its equal-row-count neighbour"
      );
      assert.deepEqual(
        await planSyncedSessionHydration(
          db.prisma,
          ["light", "heavy"],
          { omitEventData: true },
          (message) => degrades.push(message)
        ),
        [["light", "heavy"]],
        "and with the blob nulled in SQL the same two sessions share one chunk — the payload is what costs, not the rows"
      );
      assert.equal(
        degrades.length,
        0,
        `no later plan degraded either (got: ${degrades.join(" | ")})`
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
