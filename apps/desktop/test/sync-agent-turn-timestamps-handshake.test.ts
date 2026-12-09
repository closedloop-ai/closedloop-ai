import assert from "node:assert/strict";
import { test } from "vitest";
import {
  capabilitiesFromRegistration,
  NO_AGENT_SESSION_SYNC_CAPABILITIES,
  resolveSyncCapabilityDowngrade,
  SyncCapabilityDowngrade,
} from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { parseServerCapabilities } from "../src/main/cloud/compute-target-registrar.js";
import {
  AGENT_SESSION_SYNC_INTEGRITY_VERSION,
  AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
  AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
  AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT,
  resolveAgentSessionSyncIntegrityVersion,
  sessionSyncIntegrityCursorIsStale,
} from "../src/main/database/sync-cursor-state.js";

const AGENT_TURN_STORING_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: true,
  agentTurnTimestamps: true,
  tokenEventOwner: true,
};
const PRE_AGENT_TURN_SERVER = {
  spanExtent: true,
  humanTurnTimestamps: true,
  agentTurnTimestamps: false,
  tokenEventOwner: true,
};

test("a pre-ISS-9864 server's ack leaves the agent-turn replay owed", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss9864");

  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(PRE_AGENT_TURN_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
    "an API that caps the array must not be stamped as having stored it whole"
  );
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion(AGENT_TURN_STORING_SERVER),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION
  );
  assert.notEqual(
    AGENT_SESSION_SYNC_INTEGRITY_VERSION,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
    "the two rungs must differ, or the whole handshake is decorative"
  );
  assert.equal(
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS + 1
  );

  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
      PRE_AGENT_TURN_SERVER
    ),
    false
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
      AGENT_TURN_STORING_SERVER
    ),
    true,
    "a Desktop-before-API release must self-correct on the first capable connection"
  );
  assert.equal(
    sessionSyncIntegrityCursorIsStale(
      sessionKey,
      AGENT_SESSION_SYNC_INTEGRITY_VERSION,
      AGENT_TURN_STORING_SERVER
    ),
    false
  );
});

test("the lower rungs still resolve as before beneath the new one", () => {
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion({
      spanExtent: false,
      humanTurnTimestamps: true,
      agentTurnTimestamps: true,
      tokenEventOwner: true,
    }),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT
  );
  assert.equal(
    resolveAgentSessionSyncIntegrityVersion({
      spanExtent: true,
      humanTurnTimestamps: false,
      agentTurnTimestamps: true,
      tokenEventOwner: true,
    }),
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS
  );
});

test("every session already behind the watermark is replayed for the new key", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("target-iss9864-history");
  for (const stamped of [
    3,
    4,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS,
    AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS,
  ]) {
    assert.equal(
      sessionSyncIntegrityCursorIsStale(
        sessionKey,
        stamped,
        AGENT_TURN_STORING_SERVER
      ),
      true,
      `a cursor stamped at revision ${stamped} still owes the ISS-9864 replay`
    );
  }
});

test("only an explicit true counts as storing the agent-turn timestamps", () => {
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSync: true })
      .agentTurnTimestamps,
    false
  );
  assert.equal(
    capabilitiesFromRegistration(undefined).agentTurnTimestamps,
    false
  );
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSyncHumanTurnTimestamps: true })
      .agentTurnTimestamps,
    false,
    "the human flag does not imply the agent one"
  );
  assert.equal(
    capabilitiesFromRegistration({ agentSessionSyncAgentTurnTimestamps: true })
      .agentTurnTimestamps,
    true
  );
  assert.equal(
    parseServerCapabilities({ agentSessionSyncAgentTurnTimestamps: "yes" })
      ?.agentSessionSyncAgentTurnTimestamps,
    undefined
  );
  assert.equal(
    parseServerCapabilities({ agentSessionSyncAgentTurnTimestamps: true })
      ?.agentSessionSyncAgentTurnTimestamps,
    true
  );
});

test("losing the agent-turn capability mid-tick defers the batch", () => {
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
        humanTurnTimestamps: true,
        agentTurnTimestamps: false,
      },
    }),
    SyncCapabilityDowngrade.AgentTurnTimestamps
  );
  assert.equal(
    resolveSyncCapabilityDowngrade({
      isPendingChunkDrain: false,
      captured: { ...captured, agentTurnTimestamps: false },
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
