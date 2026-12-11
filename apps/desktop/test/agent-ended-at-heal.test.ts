import assert from "node:assert/strict";
import { test } from "vitest";
import { healSweptAgentEndedAt } from "../src/main/database/agent-ended-at-heal.js";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import { chunkWatermark } from "../src/main/database/session-sync-watermark.js";
import {
  AGENT_STARTED_AT,
  BYTE_WISE_ENDED_AT,
  CHRONOLOGICAL_ENDED_AT,
  LATER_CANONICAL_EVENT,
  noopLog,
  OFFSET_STORED_ENDED_AT,
  OLD_UPDATED_AT,
  seedInactiveSession,
  seedMixedEncodingEvents,
  seedSweptRun,
} from "./agent-ended-at-heal-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  getAgent,
  getSession,
  NOW,
  seedAgent,
  seedAgentEvent,
} from "./session-sweep-fixtures.js";

test("ISS-7069: an already-swept MAIN agent is re-derived to the chronological end", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptRun(store);

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 2,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });

    const main = await getAgent(store, "main-agent");
    assert.equal(main?.ended_at, CHRONOLOGICAL_ENDED_AT);
    assert.notEqual(main?.ended_at, BYTE_WISE_ENDED_AT);
    assert.equal(
      new Date(main?.ended_at ?? 0).valueOf() -
        new Date(AGENT_STARTED_AT).valueOf(),
      9.5 * 60 * 60 * 1000
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an already-swept SUBAGENT is re-derived too — the population reimport cannot reach", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptRun(store);

    await healSweptAgentEndedAt(prisma, NOW, noopLog);

    const sub = await getAgent(store, "sub-agent");
    assert.equal(
      sub?.ended_at,
      CHRONOLOGICAL_ENDED_AT,
      "the subagent is re-derived from its OWN events"
    );
    assert.notEqual(sub?.ended_at, BYTE_WISE_ENDED_AT);
  } finally {
    await close();
  }
});

test("ISS-7069: the heal converges — a second run heals nothing and re-emits nothing", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSweptRun(store);

    const first = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.equal(first.healed, 2);
    const healedValue = (await getAgent(store, "main-agent"))?.ended_at;
    const bumped = (await getSession(store, "run"))?.updated_at;
    assert.equal(bumped, chunkWatermark(NOW, 0));

    const later = "2026-06-23T12:00:00.000Z";
    const second = await healSweptAgentEndedAt(prisma, later, noopLog);
    assert.deepEqual(second, {
      healed: 0,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(
      (await getAgent(store, "main-agent"))?.ended_at,
      healedValue,
      "the corrected value is untouched by the second run"
    );
    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      bumped,
      "the session is NOT re-queued to the cloud a second time"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an already-correct agent is neither rewritten nor re-queued", async () => {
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
      CHRONOLOGICAL_ENDED_AT
    );
    await seedMixedEncodingEvents(store, "run", "worker");

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 0,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      OLD_UPDATED_AT,
      "a correct row is not re-emitted to the cloud"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an agent ended LATER than its own last event is never moved backward", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const importerEnd = "2026-06-22T20:00:00.000Z";
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "main",
      importerEnd
    );
    await seedMixedEncodingEvents(store, "run", "worker");

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.equal(result.healed, 0);
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      importerEnd,
      "a good later stamp survives the heal"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: the ended_at >= started_at floor is preserved by the repair", async () => {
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
      "2026-06-22T01:00:00.000Z"
    );
    await seedAgentEvent(
      store,
      "ev-0",
      "run",
      "worker",
      "2026-06-22T01:00:00.000Z"
    );
    await seedAgentEvent(
      store,
      "ev-1",
      "run",
      "worker",
      "2026-06-22T04:00:00+05:30"
    );

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.equal(result.healed, 1);
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      AGENT_STARTED_AT,
      "floored to the agent's own start, not moved to an earlier event"
    );
    assert.ok(
      new Date((await getAgent(store, "worker"))?.ended_at ?? 0).valueOf() >=
        new Date(AGENT_STARTED_AT).valueOf(),
      "duration is never negative"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an agent whose STORED ended_at is offset-form is discovered and healed", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      "subagent",
      OFFSET_STORED_ENDED_AT
    );
    await seedAgentEvent(
      store,
      "ev-0",
      "run",
      "worker",
      OFFSET_STORED_ENDED_AT
    );
    await seedAgentEvent(store, "ev-1", "run", "worker", LATER_CANONICAL_EVENT);

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 1,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      LATER_CANONICAL_EVENT,
      "the stored offset form is 14:30Z, so 18:00Z is the real end"
    );
    assert.notEqual(
      (await getAgent(store, "worker"))?.ended_at,
      OFFSET_STORED_ENDED_AT
    );
    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      chunkWatermark(NOW, 0),
      "and the correction is re-queued to the cloud"
    );
  } finally {
    await close();
  }
});

test("ISS-7069: an agent whose STARTED_AT is offset-form is discovered though every event is canonical", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedInactiveSession(store, "run");
    await seedAgent(
      store,
      "worker",
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      OFFSET_STORED_ENDED_AT,
      "main",
      OFFSET_STORED_ENDED_AT
    );
    await seedAgentEvent(store, "ev-0", "run", "worker", LATER_CANONICAL_EVENT);

    const result = await healSweptAgentEndedAt(prisma, NOW, noopLog);
    assert.deepEqual(result, {
      healed: 1,
      failedChunks: 0,
      unreadable: 0,
      legacy: 0,
    });
    assert.equal(
      (await getAgent(store, "worker"))?.ended_at,
      LATER_CANONICAL_EVENT,
      "the agent no longer ends 3.5h before its own last event"
    );
    assert.equal(
      (await getSession(store, "run"))?.updated_at,
      chunkWatermark(NOW, 0),
      "and the correction is re-queued to the cloud"
    );
  } finally {
    await close();
  }
});
