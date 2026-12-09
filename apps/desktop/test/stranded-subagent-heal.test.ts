import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { startBootMaintenance } from "../src/main/database/boot-maintenance.js";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import { healStrandedSubagents } from "../src/main/database/stranded-subagent-heal.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import {
  AGENT_STARTED_AT,
  CHRONOLOGICAL_ENDED_AT,
  failWriteOnCall,
  mutateBeforeWrite,
  noopLog,
  OLD_UPDATED_AT,
  RETRY_NEXT_BOOT_LOG_RE,
  seedMixedEncodingEvents,
} from "./agent-ended-at-heal-fixtures.js";
import { emptyAttributionCache } from "./attribution-test-helpers.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  getAgent,
  getSession,
  NOW,
  type Store,
  seedAgent,
  seedSession,
} from "./session-sweep-fixtures.js";

const SELF_REPORTED_ENDED_AT = "2026-06-22T11:00:00.000Z";

const FAILED_CHUNK_LOG_RE = /stranded subagent heal failed for chunk/;

async function seedStrandedRun(
  store: Store,
  sessionId: string,
  sessionStatus: string
): Promise<void> {
  await seedSession(
    store,
    sessionId,
    sessionStatus,
    OLD_UPDATED_AT,
    OLD_UPDATED_AT,
    AGENT_STARTED_AT
  );
  await seedAgent(
    store,
    `${sessionId}-sub`,
    sessionId,
    DESKTOP_AGENT_STATUS.WORKING,
    AGENT_STARTED_AT,
    "subagent",
    null
  );
  await seedMixedEncodingEvents(store, sessionId, `${sessionId}-sub`);
}

test("ISS-7474: a subagent stranded on an `error` session is closed at `completed`", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    const result = await healStrandedSubagents(prisma, NOW, noopLog);
    assert.deepEqual(result, { healed: 1, failedChunks: 0, skipped: 0 });

    const sub = await getAgent(store, "err-run-sub");
    assert.equal(sub?.status, DESKTOP_AGENT_STATUS.COMPLETED);
  } finally {
    await close();
  }
});

test("ISS-7474: an `inactive` session's stranded subagent is closed too", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "done-run", SESSION_STATUS.INACTIVE);

    assert.deepEqual(await healStrandedSubagents(prisma, NOW, noopLog), {
      healed: 1,
      failedChunks: 0,
      skipped: 0,
    });
    assert.equal(
      (await getAgent(store, "done-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.COMPLETED
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a closed subagent's `ended_at` is its own last activity, not the pass clock", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    await healStrandedSubagents(prisma, NOW, noopLog);

    const sub = await getAgent(store, "err-run-sub");
    assert.equal(sub?.ended_at, CHRONOLOGICAL_ENDED_AT);
    assert.notEqual(sub?.ended_at, NOW);
  } finally {
    await close();
  }
});

test("ISS-7474: an already-terminal subagent is excluded by discovery and keeps its own `ended_at`", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);
    await seedAgent(
      store,
      "self-closed-sub",
      "err-run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "subagent",
      SELF_REPORTED_ENDED_AT
    );
    await seedMixedEncodingEvents(store, "err-run", "self-closed-sub");

    const result = await healStrandedSubagents(prisma, NOW, noopLog);
    assert.deepEqual(result, { healed: 1, failedChunks: 0, skipped: 0 });

    const selfClosed = await getAgent(store, "self-closed-sub");
    assert.equal(selfClosed?.ended_at, SELF_REPORTED_ENDED_AT);
    assert.equal(selfClosed?.status, DESKTOP_AGENT_STATUS.COMPLETED);
    assert.notEqual(selfClosed?.ended_at, CHRONOLOGICAL_ENDED_AT);

    assert.equal(
      (await getAgent(store, "err-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.COMPLETED
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a stranded subagent already carrying an `ended_at` keeps that value", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "err-run",
      SESSION_STATUS.ERROR,
      OLD_UPDATED_AT,
      OLD_UPDATED_AT,
      AGENT_STARTED_AT
    );
    await seedAgent(
      store,
      "stamped-sub",
      "err-run",
      DESKTOP_AGENT_STATUS.WORKING,
      AGENT_STARTED_AT,
      "subagent",
      SELF_REPORTED_ENDED_AT
    );
    await seedMixedEncodingEvents(store, "err-run", "stamped-sub");

    await healStrandedSubagents(prisma, NOW, noopLog);

    const sub = await getAgent(store, "stamped-sub");
    assert.equal(sub?.status, DESKTOP_AGENT_STATUS.COMPLETED);
    assert.equal(sub?.ended_at, SELF_REPORTED_ENDED_AT);
  } finally {
    await close();
  }
});

test("ISS-7474: a subagent on a still-ACTIVE session is left running", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);
    await seedStrandedRun(store, "live-run", SESSION_STATUS.ACTIVE);

    const result = await healStrandedSubagents(prisma, NOW, noopLog);
    assert.deepEqual(result, { healed: 1, failedChunks: 0, skipped: 0 });

    const live = await getAgent(store, "live-run-sub");
    assert.equal(live?.status, DESKTOP_AGENT_STATUS.WORKING);
    assert.equal(live?.ended_at, null);
    assert.equal(
      (await getAgent(store, "err-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.COMPLETED
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a stranded MAIN agent is out of scope", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);
    await seedAgent(
      store,
      "main-agent",
      "err-run",
      DESKTOP_AGENT_STATUS.WORKING,
      AGENT_STARTED_AT,
      "main",
      null
    );

    assert.deepEqual(await healStrandedSubagents(prisma, NOW, noopLog), {
      healed: 1,
      failedChunks: 0,
      skipped: 0,
    });

    assert.equal(
      (await getAgent(store, "main-agent"))?.status,
      DESKTOP_AGENT_STATUS.WORKING
    );
  } finally {
    await close();
  }
});

test("ISS-7474: the correction reaches the cloud payload without a re-enqueue", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    await healStrandedSubagents(prisma, NOW, noopLog);

    assert.equal((await getSession(store, "err-run"))?.updated_at, NOW);

    const syncSource = createSqliteSessionSyncSource(prisma);
    const [session] = await syncSource.loadSyncedSessions(
      ["err-run"],
      emptyAttributionCache()
    );
    assert.ok(session, "the healed session hydrated for sync");
    const synced = session.agents?.find(
      (row) => row.externalAgentId === "err-run-sub"
    );
    assert.ok(synced, "the healed subagent is in the payload");
    assert.equal(synced.status, DESKTOP_AGENT_STATUS.COMPLETED);
    assert.equal(synced.endedAt, CHRONOLOGICAL_ENDED_AT);
  } finally {
    await close();
  }
});

test("ISS-7474: the boot-maintenance chain runs the repair", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    await startBootMaintenance(prisma, noopLog);

    assert.equal(
      (await getAgent(store, "err-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.COMPLETED,
      "the background boot chain closed the stranded subagent"
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a failed chunk is isolated and reported, and the rest still heal", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "run-a", SESSION_STATUS.ERROR);
    await seedStrandedRun(store, "run-b", SESSION_STATUS.ERROR);
    const logged: string[] = [];

    const result = await healStrandedSubagents(
      failWriteOnCall(prisma, 1),
      NOW,
      (message) => logged.push(message),
      1
    );

    assert.equal(result.failedChunks, 1);
    assert.equal(result.healed, 1, "the surviving chunk still landed");
    assert.equal(result.skipped, 0, "a failed chunk is not double-counted");
    assert.ok(
      logged.some((line) => FAILED_CHUNK_LOG_RE.test(line)),
      "the failed chunk is reported rather than swallowed"
    );
    assert.ok(logged.some((line) => RETRY_NEXT_BOOT_LOG_RE.test(line)));
  } finally {
    await close();
  }
});

test("ISS-7474: a terminal session with more stranded subagents than the chunk size is fully healed in ONE pass", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "err-run",
      SESSION_STATUS.ERROR,
      OLD_UPDATED_AT,
      OLD_UPDATED_AT,
      AGENT_STARTED_AT
    );
    const subIds = ["err-run-sub-0", "err-run-sub-1", "err-run-sub-2"];
    for (const id of subIds) {
      await seedAgent(
        store,
        id,
        "err-run",
        DESKTOP_AGENT_STATUS.WORKING,
        AGENT_STARTED_AT,
        "subagent",
        null
      );
      await seedMixedEncodingEvents(store, "err-run", id);
    }

    const result = await healStrandedSubagents(prisma, NOW, noopLog, 1);

    for (const id of subIds) {
      assert.equal(
        (await getAgent(store, id))?.status,
        DESKTOP_AGENT_STATUS.COMPLETED,
        `${id} was closed rather than left stranded by this pass's own bump`
      );
    }
    assert.deepEqual(result, { healed: 3, failedChunks: 0, skipped: 0 });
    assert.equal(
      (await getSession(store, "err-run"))?.updated_at,
      "2026-06-22T12:00:00.002Z"
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a session a live writer touched during the pass is held back, not stamped backwards", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);
    const AFTER_PASS_START = "2026-06-22T12:30:00.000Z";
    await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
      AFTER_PASS_START,
      "err-run",
    ]);
    await seedStrandedRun(store, "quiet-run", SESSION_STATUS.ERROR);

    const result = await healStrandedSubagents(prisma, NOW, noopLog);
    assert.deepEqual(result, { healed: 1, failedChunks: 0, skipped: 0 });

    assert.equal(
      (await getSession(store, "err-run"))?.updated_at,
      AFTER_PASS_START
    );
    assert.equal(
      (await getAgent(store, "err-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.WORKING
    );
    assert.equal(
      (await getAgent(store, "quiet-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.COMPLETED
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a subagent closed by a live writer inside the discovery→write window is not re-written", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    const result = await healStrandedSubagents(
      mutateBeforeWrite(prisma, async () => {
        await store.query(
          "UPDATE agents SET status = $1, ended_at = $2 WHERE id = $3",
          [
            DESKTOP_AGENT_STATUS.COMPLETED,
            SELF_REPORTED_ENDED_AT,
            "err-run-sub",
          ]
        );
      }),
      NOW,
      noopLog
    );

    assert.deepEqual(result, { healed: 0, failedChunks: 0, skipped: 1 });
    assert.equal(
      (await getAgent(store, "err-run-sub"))?.ended_at,
      SELF_REPORTED_ENDED_AT
    );
    assert.equal(
      (await getSession(store, "err-run"))?.updated_at,
      OLD_UPDATED_AT
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a session a live writer stamps forward inside the discovery→write window is held back", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);
    const LIVE_WRITE_AT = "2026-06-22T12:30:00.000Z";

    const result = await healStrandedSubagents(
      mutateBeforeWrite(prisma, async () => {
        await store.query("UPDATE sessions SET updated_at = $1 WHERE id = $2", [
          LIVE_WRITE_AT,
          "err-run",
        ]);
      }),
      NOW,
      noopLog
    );

    assert.deepEqual(result, { healed: 0, failedChunks: 0, skipped: 1 });
    assert.equal(
      (await getAgent(store, "err-run-sub"))?.status,
      DESKTOP_AGENT_STATUS.WORKING
    );
    assert.equal(
      (await getSession(store, "err-run"))?.updated_at,
      LIVE_WRITE_AT
    );
  } finally {
    await close();
  }
});

test("ISS-7474: a chunk-mate that stops qualifying does not drag its own session into the sync bump", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "run-a", SESSION_STATUS.ERROR);
    await seedStrandedRun(store, "run-b", SESSION_STATUS.ERROR);

    const result = await healStrandedSubagents(
      mutateBeforeWrite(prisma, async () => {
        await store.query("UPDATE agents SET status = $1 WHERE id = $2", [
          DESKTOP_AGENT_STATUS.COMPLETED,
          "run-a-sub",
        ]);
      }),
      NOW,
      noopLog,
      10
    );

    assert.deepEqual(result, { healed: 1, failedChunks: 0, skipped: 1 });
    assert.equal(
      (await getSession(store, "run-a"))?.updated_at,
      OLD_UPDATED_AT
    );
    assert.equal((await getSession(store, "run-b"))?.updated_at, NOW);
  } finally {
    await close();
  }
});

test("ISS-7474: the pass is idempotent — a second run writes nothing", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedStrandedRun(store, "err-run", SESSION_STATUS.ERROR);

    assert.deepEqual(await healStrandedSubagents(prisma, NOW, noopLog), {
      healed: 1,
      failedChunks: 0,
      skipped: 0,
    });
    const afterFirst = await getAgent(store, "err-run-sub");

    const SECOND_PASS = "2026-06-22T13:00:00.000Z";
    assert.deepEqual(
      await healStrandedSubagents(prisma, SECOND_PASS, noopLog),
      { healed: 0, failedChunks: 0, skipped: 0 }
    );

    assert.deepEqual(await getAgent(store, "err-run-sub"), afterFirst);
    assert.equal((await getSession(store, "err-run"))?.updated_at, NOW);
  } finally {
    await close();
  }
});
