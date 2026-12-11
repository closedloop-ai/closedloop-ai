import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import {
  capabilitiesFromRegistration,
  NO_AGENT_SESSION_SYNC_CAPABILITIES,
  resolveSyncCapabilityDowngrade,
  SyncCapabilityDowngrade,
} from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import {
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { parseServerCapabilities } from "../src/main/cloud/compute-target-registrar.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  AGENT_SESSION_SYNC_INTEGRITY_VERSION,
  AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
  AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
  resolveAgentSessionSyncIntegrityVersion,
  sessionSyncIntegrityCursorIsStale,
} from "../src/main/database/sync-cursor-state.js";

const CURSOR_STATE = {
  observedTopUpdatedAt: "2026-08-24T12:00:00.000Z",
  observedIdsAtTopUpdatedAt: ["session-a"],
  deadLetteredIds: [],
};

const CLEARED_CURSOR = {
  observedTopUpdatedAt: null,
  observedIdsAtTopUpdatedAt: [],
  deadLetteredIds: [],
};

const EXTENT_STORING_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: true,
  agentTurnTimestamps: true,
  tokenEventOwner: true,
};
const PRE_EXTENT_SERVER = {
  spanExtent: false,
  humanTurnTimestamps: false,
  agentTurnTimestamps: false,
  tokenEventOwner: false,
};

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function withDatabase(run: (db: Db) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "span-extent-handshake-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-08-24T12:00:00.000Z",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("the hello ack decides the revision this lane may claim to have delivered", () => {
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(EXTENT_STORING_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION
  );
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(PRE_EXTENT_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT
  );
  assert.notEqual(
    AGENT_SESSION_SYNC_INTEGRITY_VERSION,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
    "the two rungs must differ, or the whole handshake is decorative"
  );
});

test("an OLD server's ack leaves the extent replay owed; a capable one settles it", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss5850");

  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
      PRE_EXTENT_SERVER
    ),
    false,
    "an honest pre-extent stamp must not re-walk the corpus on every boot"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
      EXTENT_STORING_SERVER
    ),
    true,
    "the deferred replay must fire on the first connection to a capable server"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION,
      EXTENT_STORING_SERVER
    ),
    false,
    "the repair is one-shot, not a re-walk on every tick"
  );
});

test("meeting an older server again does not re-walk a cursor already stamped at the current revision", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss5850-rollback");

  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION,
      PRE_EXTENT_SERVER
    ),
    false
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(sessionKey, null, PRE_EXTENT_SERVER),
    true
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      buildAgentComponentSyncSourceKey("target-iss5850-rollback"),
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
      EXTENT_STORING_SERVER
    ),
    false
  );
});

test("a cursor advanced against a pre-extent server is cleared by a capable one", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("target-durable-skew");

    await db.syncSource.advanceSyncState?.(
      sourceKey,
      CURSOR_STATE,
      PRE_EXTENT_SERVER
    );
    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey, PRE_EXTENT_SERVER),
      CURSOR_STATE,
      "the same server must resume, not re-walk"
    );

    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey, EXTENT_STORING_SERVER),
      CLEARED_CURSOR,
      "a capable server must clear the watermark so the extent replay happens"
    );

    await db.syncSource.advanceSyncState?.(
      sourceKey,
      CURSOR_STATE,
      EXTENT_STORING_SERVER
    );
    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey, EXTENT_STORING_SERVER),
      CURSOR_STATE,
      "and the repair must be self-limiting once it has actually been delivered"
    );
  });
});

test("a batch whose server stopped storing the extent mid-tick is deferred, not acked", () => {
  const captured = {
    compression: false,
    activityChunking: false,
    prRefChunking: false,
    monitoredActivity: false,
    spanExtent: true,
    humanTurnTimestamps: true,
    agentTurnTimestamps: true,
    tokenEventOwner: false,
    operationEvidencePaging: false,
  };

  const stillStoringHumanTurns = {
    ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
    humanTurnTimestamps: true,
    agentTurnTimestamps: true,
  };
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured,
      current: { ...stillStoringHumanTurns, spanExtent: false },
    }),
    SyncCapabilityDowngrade.SpanExtent
  );
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured,
      current: { ...stillStoringHumanTurns, spanExtent: true },
    }),
    null
  );
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured: { ...captured, spanExtent: false },
      current: { ...stillStoringHumanTurns, spanExtent: true },
    }),
    null
  );
});

test("only an explicit true from the server counts as storing the extent", () => {
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSync: true }).spanExtent,
    false
  );
  assert.equal(capabilitiesFromRegistration(undefined).spanExtent, false);
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSyncSpanExtent: true })
      .spanExtent,
    true
  );

  assert.deepEqual(
    parseServerCapabilities({ agentSessionSyncSpanExtent: true }),
    {
      agentSessionSyncSpanExtent: true,
    }
  );
  assert.equal(
    parseServerCapabilities({ agentSessionSyncSpanExtent: "true" }),
    undefined
  );
});

const HUMAN_TURN_STORING_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: true,
  agentTurnTimestamps: true,
  tokenEventOwner: true,
};
const PRE_HUMAN_TURN_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: false,
  agentTurnTimestamps: false,
  tokenEventOwner: true,
};

test("a pre-ISS-7896 server's ack leaves the human-turn replay owed", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss7896");

  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(PRE_HUMAN_TURN_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
    "an API that caps the array must not be stamped as having stored it whole"
  );
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(HUMAN_TURN_STORING_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION
  );
  assert.notEqual(
    AGENT_SESSION_SYNC_INTEGRITY_VERSION,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
    "the two rungs must differ, or the whole handshake is decorative"
  );

  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
      PRE_HUMAN_TURN_SERVER
    ),
    false
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
      HUMAN_TURN_STORING_SERVER
    ),
    true,
    "a Desktop-before-API release must self-correct on the first capable connection"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION,
      HUMAN_TURN_STORING_SERVER
    ),
    false
  );
});

test("every session already behind the watermark is replayed for the new key", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss7896-history");
  for (const stamped of [
    3,
    4,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
  ]) {
    assert.equal(
      sessionSyncIntegrityCursorIsStale(
        sessionKey,
        stamped,
        HUMAN_TURN_STORING_SERVER
      ),
      true,
      `a cursor stamped at revision ${stamped} still owes the ISS-7896 replay`
    );
  }
});

test("only an explicit true counts as storing the human-turn timestamps", () => {
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSync: true })
      .humanTurnTimestamps,
    false
  );
  assert.equal(
    capabilitiesFromRegistration(undefined).humanTurnTimestamps,
    false
  );
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSyncHumanTurnTimestamps: true })
      .humanTurnTimestamps,
    true
  );
  assert.equal(
    parseServerCapabilities({ agentSessionSyncHumanTurnTimestamps: "yes" })
      ?.agentSessionSyncHumanTurnTimestamps,
    undefined
  );
  assert.equal(
    parseServerCapabilities({ agentSessionSyncHumanTurnTimestamps: true })
      ?.agentSessionSyncHumanTurnTimestamps,
    true
  );
});

test("losing the human-turn capability mid-tick defers the batch", () => {
  const captured = {
    compression: false,
    activityChunking: false,
    prRefChunking: false,
    monitoredActivity: false,
    spanExtent: true,
    humanTurnTimestamps: true,
    agentTurnTimestamps: true,
    tokenEventOwner: false,
    operationEvidencePaging: false,
  };
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured,
      current: {
        ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
        spanExtent: true,
        humanTurnTimestamps: false,
      },
    }),
    SyncCapabilityDowngrade.HumanTurnTimestamps
  );
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured: { ...captured, humanTurnTimestamps: false },
      current: {
        ...NO_AGENT_SESSION_SYNC_CAPABILITIES,
        spanExtent: true,
        humanTurnTimestamps: true,
        agentTurnTimestamps: true,
      },
    }),
    null
  );
});
