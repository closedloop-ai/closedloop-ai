import assert from "node:assert/strict";
import { test } from "vitest";
import { healSweptAgentEndedAt } from "../src/main/database/agent-ended-at-heal.js";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import {
  AGENT_STARTED_AT,
  BYTE_WISE_ENDED_AT,
  EARLIER_CANONICAL_EVENT,
  LEGACY_LOG_RE,
  noopLog,
  OLD_UPDATED_AT,
  seedInactiveSession,
  seedMixedEncodingEvents,
  seedSweptAgentIn,
  UNCANONICALIZABLE,
  UNREADABLE_LOG_RE,
} from "./agent-ended-at-heal-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  getAgent,
  getSession,
  NOW,
  seedAgent,
  seedAgentEvent,
} from "./session-sweep-fixtures.js";

test("ISS-7069: a legacy-mode agent is left exactly as main stored it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "main",
      BYTE_WISE_ENDED_AT
    );
    await seedAgentEvent(
      store,
      "ev-0",
      "run",
      "worker",
      EARLIER_CANONICAL_EVENT
    );
    await seedAgentEvent(store, "ev-1", "run", "worker", UNCANONICALIZABLE);

    const logs: string[] = [];
    const result = await healSweptAgentEndedAt(prisma, NOW, (m) =>
      logs.push(m)
    );
    assert.deepEqual(result, {
      healed: 0,
      failedChunks: 0,
      unreadable: 0,
      legacy: 1,
    });
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", LEGACY_LOG_RE);
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      BYTE_WISE_ENDED_AT,
      "legacy mode keeps main's value verbatim"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an un-canonicalizable stored ended_at is counted and reported, never rewritten", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "main",
      UNCANONICALIZABLE
    );
    await seedMixedEncodingEvents(store, "run", "worker");

    const logs: string[] = [];
    const result = await healSweptAgentEndedAt(prisma, NOW, (m) =>
      logs.push(m)
    );
    assert.deepEqual(result, {
      healed: 0,
      failedChunks: 0,
      unreadable: 1,
      legacy: 0,
    });
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", UNREADABLE_LOG_RE);
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      UNCANONICALIZABLE,
      "the unreadable value is left as stored, not guessed at"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: a non-terminal agent is left to the live sweep", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    for (const [agentId, status] of [
      ["running-agent", DESKTOP_AGENT_STATUS.RUNNING],
      ["working-agent", DESKTOP_AGENT_STATUS.WORKING],
    ] as const) {
      await seedSweptAgentIn(store, "run", agentId, status, BYTE_WISE_ENDED_AT);
    }

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 0,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    for (const agentId of ["running-agent", "working-agent"]) {
      assert.equal(
        (await getAgent(store, agentId))?.ended_at,
        BYTE_WISE_ENDED_AT,
        `${agentId} is not this pass's population`
      );
    }
  } finally {
    await close();
  }
});

test("ISS-7069: an agent with no events at all is never touched", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "main",
      BYTE_WISE_ENDED_AT
    );

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 0,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      BYTE_WISE_ENDED_AT,
      "an event-less agent keeps its only evidence"
    );
    assert.equal((await getSession(store, "run"))?.updated_at, OLD_UPDATED_AT);
  } finally {
    await close();
  }
});
