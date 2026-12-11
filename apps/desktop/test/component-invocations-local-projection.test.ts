import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AgentComponentInvocationSyncLocalError,
} from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { INVOCATION_ROWS_PER_CHUNK } from "../src/main/database/component-invocation-row-writer.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-07-22T17:00:00.000Z";
const MULTI_CHUNK_INVOCATIONS = INVOCATION_ROWS_PER_CHUNK * 2 + 5;
const TOOL_COMPONENT_KEY = "Read";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function openDb(dir: string): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
}

async function invocationCount(db: Db, sessionId: string): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ n: number }[]>(
    "SELECT COUNT(*) AS n FROM agent_component_invocations WHERE session_id = $1",
    sessionId
  );
  return Number(rows[0]?.n ?? 0);
}

function readOutbox(
  db: Db,
  sessionId: string
): Promise<
  { status: string; last_error: string | null; part_count: number }[]
> {
  return db.prisma.client.$queryRawUnsafe(
    `SELECT status, last_error, part_count
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    sessionId
  );
}

describe("ISS-5255 invocation local projection against real SQLite", () => {
  test("a multi-chunk session projects every invocation and rolls the usage up", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-multi-chunk-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-multi-chunk";
      const result = await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: "2026-07-22T17:05:00.000Z",
          toolUses: Array.from(
            { length: MULTI_CHUNK_INVOCATIONS },
            (_, index) => ({
              id: `toolu_multi_chunk_${index}`,
              name: TOOL_COMPONENT_KEY,
              timestamp: `2026-07-22T17:00:${String(index % 60).padStart(2, "0")}.000Z`,
            })
          ),
        }),
        "claude"
      );

      assert.equal(result.incomplete, undefined);
      assert.equal(
        await invocationCount(db, sessionId),
        MULTI_CHUNK_INVOCATIONS
      );
      const usage = await db.prisma.client.$queryRawUnsafe<
        { invocations: number }[]
      >(
        `SELECT invocations FROM agent_component_session_usage
          WHERE session_id = $1 AND component_kind = $2
            AND component_key = $3`,
        sessionId,
        AgentComponentInvocationKind.Tool,
        TOOL_COMPONENT_KEY
      );
      assert.equal(Number(usage[0]?.invocations), MULTI_CHUNK_INVOCATIONS);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a generation the wire contract rejects is dead-lettered while the local projection survives", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aci-wire-dead-letter-"));
    const db = await openDb(dir);
    try {
      const sessionId = "session-wire-dead-letter";
      const oversizedToolName = "K".repeat(
        AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES + 1
      );
      const result = await db.importer.importSession(
        makeSession({
          sessionId,
          startedAt: NOW,
          endedAt: "2026-07-22T17:05:00.000Z",
          toolUses: [
            { id: "toolu_oversized", name: oversizedToolName, timestamp: NOW },
          ],
        }),
        "claude"
      );

      assert.equal(result.incomplete, undefined);
      assert.equal(await invocationCount(db, sessionId), 1);
      assert.deepEqual(await readOutbox(db, sessionId), [
        {
          status: OutboxStatus.DeadLettered,
          last_error:
            AgentComponentInvocationSyncLocalError.GenerationWireLimitExceeded,
          part_count: 1,
        },
      ]);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
