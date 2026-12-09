import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { sweepExpiredSessions } from "../src/main/database/session-maintenance.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import { NOW, type Store, seedSession } from "./session-sweep-fixtures.js";

const EXPIRED_ACTIVITY = "2026-01-01T00:00:00.000Z";
const SOURCE_KEY = "compute-target-a";

async function seedOutboxRow(
  store: Store,
  sessionId: string,
  status: string,
  sourceKey = SOURCE_KEY
): Promise<void> {
  await store.query(
    `INSERT INTO agent_session_sync_outbox
       (source_key, external_session_id, status, sync_class, attempt_count,
        next_attempt_at, last_error, created_at, updated_at)
     VALUES ($1, $2, $3, 'backfill', 0, NULL, NULL, $4, $4)`,
    [sourceKey, sessionId, status, EXPIRED_ACTIVITY]
  );
}

async function sessionExists(store: Store, id: string): Promise<boolean> {
  const result = await store.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM sessions WHERE id = $1",
    [id]
  );
  return Number(result.rows[0]?.n ?? 0) > 0;
}

test("ISS-6031: a past-window session with an UNRESOLVED sync-outbox row is kept, not purged", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "owed", SESSION_STATUS.INACTIVE, EXPIRED_ACTIVITY);
    await seedOutboxRow(store, "owed", OutboxStatus.Pending);

    await seedSession(
      store,
      "acked",
      SESSION_STATUS.INACTIVE,
      EXPIRED_ACTIVITY
    );

    await seedSession(
      store,
      "abandoned",
      SESSION_STATUS.INACTIVE,
      EXPIRED_ACTIVITY
    );
    await seedOutboxRow(store, "abandoned", OutboxStatus.DeadLettered);

    await seedSession(
      store,
      "unknown-status",
      SESSION_STATUS.INACTIVE,
      EXPIRED_ACTIVITY
    );
    await seedOutboxRow(store, "unknown-status", "some_future_status");

    const { purged, deferredUndelivered } = await sweepExpiredSessions(
      prisma,
      NOW
    );

    assert.equal(
      purged,
      1,
      "only the acked row, which owes nothing, is purged"
    );
    assert.equal(
      deferredUndelivered,
      3,
      "every unresolved row is reported, not silently kept"
    );
    assert.equal(
      await sessionExists(store, "owed"),
      true,
      "a session the cloud has never received survives its retention window"
    );
    assert.equal(
      await sessionExists(store, "abandoned"),
      true,
      "a dead-lettered session is awaiting re-drive, not delivered — it survives too"
    );
    assert.equal(
      await sessionExists(store, "unknown-status"),
      true,
      "an unrecognized status resolves toward retention, never toward deletion"
    );
    assert.equal(await sessionExists(store, "acked"), false);
  } finally {
    await close();
  }
});

test("ISS-6031: the deferral is bounded — the same session purges once its outbox row settles", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "owed", SESSION_STATUS.INACTIVE, EXPIRED_ACTIVITY);
    await seedOutboxRow(store, "owed", OutboxStatus.Pending);

    const first = await sweepExpiredSessions(prisma, NOW);
    assert.equal(first.purged, 0);
    assert.equal(first.deferredUndelivered, 1);

    await store.query(
      "DELETE FROM agent_session_sync_outbox WHERE external_session_id = $1",
      ["owed"]
    );

    const second = await sweepExpiredSessions(prisma, NOW);
    assert.equal(second.purged, 1, "the delivered session is purged as before");
    assert.equal(second.deferredUndelivered, 0);
    assert.equal(await sessionExists(store, "owed"), false);
  } finally {
    await close();
  }
});

test("ISS-6031: a pending row under ANY source key defers the purge", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "owed-elsewhere",
      SESSION_STATUS.INACTIVE,
      EXPIRED_ACTIVITY
    );
    await seedOutboxRow(
      store,
      "owed-elsewhere",
      OutboxStatus.Pending,
      "compute-target-b"
    );

    const { purged, deferredUndelivered } = await sweepExpiredSessions(
      prisma,
      NOW
    );
    assert.equal(purged, 0);
    assert.equal(deferredUndelivered, 1);
    assert.equal(await sessionExists(store, "owed-elsewhere"), true);
  } finally {
    await close();
  }
});
