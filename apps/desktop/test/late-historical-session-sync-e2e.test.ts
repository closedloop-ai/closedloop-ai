import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  makeServiceWithIdentity,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const COMPUTE_TARGET = "compute-target-iss5086";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);

const IMPORT_RECENT_AT = "2026-08-04T00:20:00.000Z";
const IMPORT_HISTORICAL_AT = "2026-08-04T00:43:06.000Z";

const HISTORICAL_STARTED_AT = "2026-08-03T22:09:18.626Z";
const HISTORICAL_ENDED_AT = "2026-08-03T23:08:37.780Z";
const RECENT_STARTED_AT = "2026-08-04T00:10:00.000Z";
const RECENT_ENDED_AT = "2026-08-04T00:19:00.000Z";

const RECENT_ID = "recent-session-advances-cursor";
const HISTORICAL_ID = "late-historical-below-cursor";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function uploadedIds(batches: AgentSessionSyncTransportPayload[]): string[] {
  return batches.flatMap((batch) =>
    batch.sessions.map((session) => session.externalSessionId)
  );
}

async function drainSync(
  db: Db,
  sent: AgentSessionSyncTransportPayload[]
): Promise<void> {
  const service = makeServiceWithIdentity(
    db.syncSource,
    (batch) => {
      sent.push(batch);
      return Promise.resolve({ accepted: true as const });
    },
    COMPUTE_TARGET
  );
  service.start();
  try {
    await settleSelfContinuedDrain(service);
  } finally {
    service.stop();
  }
  await db.writeQueue.drain();
}

async function pendingOutboxIds(db: Db): Promise<string[]> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { external_session_id: string }[]
  >(
    "SELECT external_session_id FROM agent_session_sync_outbox WHERE source_key = ? AND status = ? ORDER BY external_session_id",
    SOURCE_KEY,
    OutboxStatus.Pending
  );
  return rows.map((row) => row.external_session_id);
}

test("ISS-5086: a late historical session below the cursor is uploaded, acked, and cleared from the outbox", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "late-historical-sync-"));
  let clock = IMPORT_RECENT_AT;
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => clock,
  });

  try {
    const recent = await db.importer.importSession(
      makePopulatedSession({
        sessionId: RECENT_ID,
        startedAt: RECENT_STARTED_AT,
        endedAt: RECENT_ENDED_AT,
      }),
      "claude"
    );
    assert.notEqual(recent.failed, true, "recent session must import");

    const firstPass: AgentSessionSyncTransportPayload[] = [];
    await drainSync(db, firstPass);
    assert.ok(
      uploadedIds(firstPass).includes(RECENT_ID),
      "the recent session must upload first so the cursor genuinely advances"
    );
    assert.deepEqual(
      await pendingOutboxIds(db),
      [],
      "an accepted ack must clear the recent session's outbox row"
    );

    clock = IMPORT_HISTORICAL_AT;
    const historical = await db.importer.importSession(
      makePopulatedSession({
        sessionId: HISTORICAL_ID,
        startedAt: HISTORICAL_STARTED_AT,
        endedAt: HISTORICAL_ENDED_AT,
      }),
      "claude"
    );
    assert.notEqual(historical.failed, true, "historical session must import");

    const secondPass: AgentSessionSyncTransportPayload[] = [];
    await drainSync(db, secondPass);

    assert.ok(
      uploadedIds(secondPass).includes(HISTORICAL_ID),
      `the late historical session must be uploaded; got ${JSON.stringify(uploadedIds(secondPass))}`
    );
    assert.deepEqual(
      await pendingOutboxIds(db),
      [],
      "the acked historical session must leave no pending outbox row"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5086: a restart after the repair re-walks nothing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "late-historical-restart-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  let clock = IMPORT_RECENT_AT;

  try {
    const first = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => clock,
    });
    const sentBeforeRestart: AgentSessionSyncTransportPayload[] = [];
    try {
      await first.importer.importSession(
        makePopulatedSession({
          sessionId: RECENT_ID,
          startedAt: RECENT_STARTED_AT,
          endedAt: RECENT_ENDED_AT,
        }),
        "claude"
      );
      clock = IMPORT_HISTORICAL_AT;
      await first.importer.importSession(
        makePopulatedSession({
          sessionId: HISTORICAL_ID,
          startedAt: HISTORICAL_STARTED_AT,
          endedAt: HISTORICAL_ENDED_AT,
        }),
        "claude"
      );
      await drainSync(first, sentBeforeRestart);
      assert.ok(
        uploadedIds(sentBeforeRestart).includes(HISTORICAL_ID),
        "both sessions must be delivered before the restart"
      );
    } finally {
      await first.close();
    }

    const second = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => clock,
    });
    try {
      const afterRestart: AgentSessionSyncTransportPayload[] = [];
      await drainSync(second, afterRestart);
      assert.deepEqual(
        uploadedIds(afterRestart),
        [],
        `a restart on a drained, current-version cursor must re-upload nothing; got ${JSON.stringify(uploadedIds(afterRestart))}`
      );
    } finally {
      await second.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
