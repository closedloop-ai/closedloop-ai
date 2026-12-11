import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { healSweptAgentEndedAt } from "../src/main/database/agent-ended-at-heal.js";
import { startBootMaintenance } from "../src/main/database/boot-maintenance.js";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import { chunkWatermark } from "../src/main/database/session-sync-watermark.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import {
  AGENT_STARTED_AT,
  BYTE_WISE_ENDED_AT,
  CHRONOLOGICAL_ENDED_AT,
  FAILED_CHUNK_LOG_RE,
  failWriteOnCall,
  mutateBeforeWrite,
  noopLog,
  OLD_UPDATED_AT,
  RETRY_NEXT_BOOT_LOG_RE,
  seedMixedEncodingEvents,
  seedSweptRun,
  seedSweptSoloAgents,
} from "./agent-ended-at-heal-fixtures.js";
import { emptyAttributionCache } from "./attribution-test-helpers.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  getAgent,
  getSession,
  NOW,
  seedAgent,
  seedSession,
} from "./session-sweep-fixtures.js";

test("ISS-7069: the corrected values reach the cloud sync payload, for main AND subagent", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptRun(store);
    await healSweptAgentEndedAt(prisma, NOW, noopLog);

    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      chunkWatermark(NOW, 0),
      "the owning session is re-queued past the durable sync cursor"
    );

    const syncSource = createSqliteSessionSyncSource(prisma);
    const [session] = await syncSource.loadSyncedSessions(
      ["run"],
      emptyAttributionCache()
    );
    assert.ok(session, "the healed session hydrated for sync");
    for (const externalAgentId of ["main-agent", "sub-agent"]) {
      const synced = session.agents?.find(
        (row) => row.externalAgentId === externalAgentId
      );
      assert.ok(synced, `${externalAgentId} is in the payload`);
      assert.equal(
        synced.endedAt,
        CHRONOLOGICAL_ENDED_AT,
        `the cloud receives ${externalAgentId}'s chronological end`
      );
      assert.notEqual(synced.endedAt, BYTE_WISE_ENDED_AT);
    }
  } finally {
    await close();
  }
});

test("ISS-7069: a terminal agent in an ACTIVE session is corrected without bumping the session", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "run",
      SESSION_STATUS.ACTIVE,
      OLD_UPDATED_AT,
      OLD_UPDATED_AT,
      AGENT_STARTED_AT
    );
    await seedAgent(
      store,
      "sub-agent",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "general-purpose",
      BYTE_WISE_ENDED_AT
    );
    await seedMixedEncodingEvents(store, "run", "sub-agent");

    assert.equal((await healSweptAgentEndedAt(prisma, NOW, noopLog)).healed, 1);
    assert.equal(
      (await getAgent(store, "sub-agent"))?.ended_at,
      CHRONOLOGICAL_ENDED_AT
    );
    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      OLD_UPDATED_AT,
      "an active session is not lifted out of the orphan sweep's cutoff predicate"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: the boot-maintenance chain runs the repair", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptRun(store);

    await startBootMaintenance(prisma, noopLog);

    assert.equal(
      (await getAgent(store, "main-agent"))?.ended_at,
      CHRONOLOGICAL_ENDED_AT,
      "the background boot chain repaired the main agent"
    );
    assert.equal(
      (await getAgent(store, "sub-agent"))?.ended_at,
      CHRONOLOGICAL_ENDED_AT,
      "the background boot chain repaired the subagent"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: a multi-chunk heal lands every chunk on its own sync watermark", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptSoloAgents(store, ["a", "b"]);

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog, 1);
    assert.deepEqual(result, {
      healed: 2,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });

    const watermarks = new Set<string>();
    for (const suffix of ["a", "b"]) {
      assert.equal(
        (await getAgent(store, `worker-${suffix}`))?.ended_at,
        CHRONOLOGICAL_ENDED_AT
      );
      const updatedAt = (await getSession(store, `run-${suffix}`))?.updated_at;
      assert.ok(updatedAt && updatedAt !== OLD_UPDATED_AT);
      watermarks.add(updatedAt);
    }
    assert.equal(
      watermarks.size,
      2,
      "each chunk gets its own watermark, not one collapsed top value"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: a failing chunk is counted and logged, and the other chunk still heals", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptSoloAgents(store, ["a", "b"]);

    const logs: string[] = [];
    const result = await healSweptAgentEndedAt(
      failWriteOnCall(prisma, 1),
      NOW,
      (m) => logs.push(m),
      1
    );
    assert.deepEqual(result, {
      healed: 1,
      failedChunks: 1,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(logs.length, 2);
    assert.match(logs[0] ?? "", FAILED_CHUNK_LOG_RE);
    assert.match(logs[1] ?? "", RETRY_NEXT_BOOT_LOG_RE);

    const endedAts = [
      (await getAgent(store, "worker-a"))?.ended_at,
      (await getAgent(store, "worker-b"))?.ended_at,
    ];
    assert.equal(
      endedAts.filter((v) => v === CHRONOLOGICAL_ENDED_AT).length,
      1,
      "exactly one agent healed"
    );
    assert.equal(
      endedAts.filter((v) => v === BYTE_WISE_ENDED_AT).length,
      1,
      "the failed chunk's agent is untouched, awaiting the next boot"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: a row that stops qualifying between discovery and write is skipped, not clobbered", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptSoloAgents(store, ["a"]);
    const parserEnd = "2026-06-22T18:00:00.000Z";

    const result = await healSweptAgentEndedAt(
      mutateBeforeWrite(prisma, async () => {
        await store.query("UPDATE agents SET ended_at = $1 WHERE id = $2", [
          parserEnd,
          "worker-a",
        ]);
      }),
      NOW,
      noopLog
    );

    assert.equal(
      result.healed,
      0,
      "the no-longer-qualifying row is not written"
    );
    assert.equal(
      (await getAgent(store, "worker-a"))?.ended_at,
      parserEnd,
      "the fresher parser evidence survives — it is not overwritten by the fold"
    );
    assert.equal(
      (await getSession(store, "run-a"))?.updated_at,
      OLD_UPDATED_AT,
      "and nothing is re-queued to the cloud for a correction that never happened"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: only the sessions whose agents were written are re-queued", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptSoloAgents(store, ["a", "b"]);
    const parserEnd = "2026-06-22T18:00:00.000Z";

    const result = await healSweptAgentEndedAt(
      mutateBeforeWrite(prisma, async () => {
        await store.query("UPDATE agents SET ended_at = $1 WHERE id = $2", [
          parserEnd,
          "worker-a",
        ]);
      }),
      NOW,
      noopLog
    );

    assert.equal(result.healed, 1, "only the still-qualifying row is written");
    assert.equal((await getAgent(store, "worker-a"))?.ended_at, parserEnd);
    assert.equal(
      (await getAgent(store, "worker-b"))?.ended_at,
      CHRONOLOGICAL_ENDED_AT
    );

    assert.equal(
      (await getSession(store, "run-a"))?.updated_at,
      OLD_UPDATED_AT,
      "the SKIPPED row's session is not re-queued by its chunk-mate's write"
    );
    assert.equal(
      (await getSession(store, "run-b"))?.updated_at,
      chunkWatermark(NOW, 0),
      "the written row's session still is"
    );
  } finally {
    await close();
  }
});
