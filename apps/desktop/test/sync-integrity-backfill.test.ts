import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  AGENT_SESSION_SYNC_INTEGRITY_VERSION,
  sessionSyncIntegrityCursorIsStale,
} from "../src/main/database/sync-cursor-state.js";

const CURRENT_STATE = {
  observedTopUpdatedAt: "2026-08-04T12:00:00.000Z",
  observedIdsAtTopUpdatedAt: ["session-a"],
  deadLetteredIds: [],
};

const PRE_MEASURED_ZERO_VERSION = 1;

const PRE_BIN_BOUNDS_VERSION = 2;

const PRE_BRANCH_MATERIALIZATION_RETRY_VERSION = 4;
const SPAN_EXTENT_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: true,
  agentTurnTimestamps: true,
  tokenEventOwner: true,
};

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function withDatabase(run: (db: Db) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sync-integrity-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-08-04T12:00:00.000Z",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-5086: a current integrity stamp resumes its durable cursor", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("target-current");
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey),
      CURRENT_STATE
    );
  });
});

test("ISS-5086: a pre-fix cursor clears once, then resumes after persistence", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("target-upgrade");
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sync_state SET sync_integrity_version = NULL WHERE source_key = ?",
        sourceKey
      )
    );

    assert.deepEqual(await db.syncSource.loadSyncState?.(sourceKey), {
      observedTopUpdatedAt: null,
      observedIdsAtTopUpdatedAt: [],
      deadLetteredIds: [],
    });

    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey),
      CURRENT_STATE,
      "the accepted repair cursor must stamp the version so the re-walk does not repeat"
    );
  });
});

test("ISS-5086: integrity-version staleness is scoped to the session lane", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-a");
  const componentKey = buildAgentComponentSyncSourceKey("target-a");

  assert.equal(sessionSyncIntegrityCursorIsStale(sessionKey, null), true);
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION
    ),
    false
  );
  assert.equal(sessionSyncIntegrityCursorIsStale(componentKey, null), false);
});

test("ISS-4569: a cursor stamped at the pre-measured-zero revision re-walks exactly once", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss4569");

  assert.equal(
    sessionSyncIntegrityCursorIsStale(sessionKey, PRE_MEASURED_ZERO_VERSION),
    true,
    "a revision-1 cursor must be stale so the upgrade re-walk fires"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION
    ),
    false,
    "and must stop being stale once re-stamped, so the re-walk never repeats"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      buildAgentComponentSyncSourceKey("target-iss4569"),
      PRE_MEASURED_ZERO_VERSION
    ),
    false
  );
});

test("ISS-5999: a cursor stamped at the pre-bin-bounds revision re-walks exactly once", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss5999");

  assert.equal(
    sessionSyncIntegrityCursorIsStale(sessionKey, PRE_BIN_BOUNDS_VERSION),
    true,
    "a revision-2 cursor must be stale so the bin-bounds re-walk fires"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION
    ),
    false,
    "and must stop being stale once re-stamped, so the re-walk never repeats"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      buildAgentComponentSyncSourceKey("target-iss5999"),
      PRE_BIN_BOUNDS_VERSION
    ),
    false
  );
});

test("ISS-8001: a cursor stamped before durable Branch retry re-walks exactly once", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss8001");

  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      PRE_BRANCH_MATERIALIZATION_RETRY_VERSION,
      SPAN_EXTENT_SERVER
    ),
    true,
    "a revision-4 cursor must be stale so full branch-ref evidence is re-sent"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION,
      SPAN_EXTENT_SERVER
    ),
    false,
    "and must stop being stale once re-stamped, so the re-walk never repeats"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      buildAgentComponentSyncSourceKey("target-iss8001"),
      PRE_BRANCH_MATERIALIZATION_RETRY_VERSION,
      SPAN_EXTENT_SERVER
    ),
    false
  );
});
