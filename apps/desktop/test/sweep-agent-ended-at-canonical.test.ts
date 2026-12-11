import assert from "node:assert/strict";
import {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { sweepOrphanedSessions } from "../src/main/database/session-maintenance.js";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { emptyAttributionCache } from "./attribution-test-helpers.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  getAgent,
  NOW,
  STALE_UPDATED_AT,
  seedAgent,
  seedAgentEvent,
  seedSession,
} from "./session-sweep-fixtures.js";

const AGENT_STARTED_AT = "2026-06-22T05:00:00.000Z";

const UNCANONICALIZABLE_EVENT = "2026-06-22T21:00:00.000+0530";

async function sweepAgentWithEvents(
  prisma: Awaited<ReturnType<typeof openTestPrisma>>["prisma"],
  store: Awaited<ReturnType<typeof openTestPrisma>>["db"],
  eventCreatedAts: readonly string[],
  startedAt: string = AGENT_STARTED_AT
) {
  await seedSession(
    store,
    "abandoned",
    SESSION_STATUS.ACTIVE,
    STALE_UPDATED_AT
  );
  await seedAgent(
    store,
    "worker",
    "abandoned",
    DESKTOP_AGENT_STATUS.RUNNING,
    startedAt
  );
  for (const [index, createdAt] of eventCreatedAts.entries()) {
    await seedAgentEvent(
      store,
      `ev-${index}`,
      "abandoned",
      "worker",
      createdAt
    );
  }

  const { swept } = await sweepOrphanedSessions(prisma, NOW);
  if (swept !== 1) {
    throw new Error(`expected exactly one swept session, got ${swept}`);
  }

  return getAgent(store, "worker");
}

test("ISS-6893: mixed-precision agent events end at the LATER instant, not the higher bytes", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const agent = await sweepAgentWithEvents(prisma, store, [
      "2026-06-22T10:00:00.500Z",
      "2026-06-22T10:00:00Z",
    ]);

    assert.equal(agent?.status, DESKTOP_AGENT_STATUS.COMPLETED);
    assert.equal(
      agent?.ended_at,
      "2026-06-22T10:00:00.500Z",
      "the half-second-later event is the agent's real last activity"
    );
    assert.notEqual(agent?.ended_at, "2026-06-22T10:00:00Z");
    assert.equal(
      new Date(agent?.ended_at ?? 0).valueOf() -
        new Date(AGENT_STARTED_AT).valueOf(),
      5 * 60 * 60_000 + 500
    );
  } finally {
    await close();
  }
});

test("ISS-6893: an offset-form agent event wins when it is the later instant, and lands as canonical UTC", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const agent = await sweepAgentWithEvents(prisma, store, [
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:30:00-05:00",
    ]);

    assert.equal(
      agent?.ended_at,
      "2026-06-22T14:30:00.000Z",
      "the offset-form event is 14:30Z, the real last activity"
    );
    assert.ok(
      isCanonicalUtcTimestamp(agent?.ended_at ?? null),
      "the winner is written in canonical UTC form, not its stored offset text"
    );
    assert.notEqual(agent?.ended_at, "2026-06-22T10:00:00.000Z");
  } finally {
    await close();
  }
});

test("ISS-6893: the started_at floor still holds when the agent's own start is offset-form", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const agent = await sweepAgentWithEvents(
      prisma,
      store,
      ["2026-06-22T10:00:00.500Z", "2026-06-22T10:00:00Z"],
      "2026-06-22T07:00:00-05:00"
    );

    assert.equal(
      agent?.ended_at,
      "2026-06-22T12:00:00.000Z",
      "ended_at is floored to the agent's own start, in canonical form"
    );
    assert.ok(
      new Date(agent?.ended_at ?? 0).valueOf() >=
        new Date("2026-06-22T07:00:00-05:00").valueOf(),
      "duration is never negative"
    );
  } finally {
    await close();
  }
});

test("ISS-6893: one un-canonicalizable agent event drops the fold to legacy mode verbatim", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const agent = await sweepAgentWithEvents(prisma, store, [
      "2026-06-22T10:00:00.000Z",
      UNCANONICALIZABLE_EVENT,
    ]);

    assert.equal(
      agent?.ended_at,
      UNCANONICALIZABLE_EVENT,
      "legacy mode keeps the byte-wise winner, as stored, exactly as main did"
    );
  } finally {
    await close();
  }
});

test("ISS-6893: the corrected agent ended_at is what the cloud sync payload carries", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const agent = await sweepAgentWithEvents(prisma, store, [
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:30:00-05:00",
    ]);
    assert.equal(agent?.ended_at, "2026-06-22T14:30:00.000Z");

    const syncSource = createSqliteSessionSyncSource(prisma);
    const [session] = await syncSource.loadSyncedSessions(
      ["abandoned"],
      emptyAttributionCache()
    );
    assert.ok(session, "the swept session hydrated for sync");

    const syncedAgent = session.agents?.find(
      (row) => row.externalAgentId === "worker"
    );
    assert.ok(syncedAgent, "the swept agent is in the payload");
    assert.equal(
      syncedAgent.endedAt,
      "2026-06-22T14:30:00.000Z",
      "the cloud receives the chronological end, not the byte-wise one"
    );
    assert.notEqual(syncedAgent.endedAt, "2026-06-22T10:00:00.000Z");
  } finally {
    await close();
  }
});

test("ISS-6893: a sibling agent's later event does not move this agent's ended_at", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSiblingAgents(store, [
      "2026-06-22T10:00:00.500Z",
      "2026-06-22T10:00:00Z",
    ]);
    await seedAgentEvent(
      store,
      "ev-sibling",
      "abandoned",
      "sibling",
      "2026-06-22T11:00:00.000Z"
    );

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const worker = await getAgent(store, "worker");
    assert.equal(worker?.ended_at, "2026-06-22T10:00:00.500Z");
    const sibling = await getAgent(store, "sibling");
    assert.equal(sibling?.ended_at, "2026-06-22T11:00:00.000Z");
  } finally {
    await close();
  }
});

test("ISS-6893: the per-agent event scope also holds in legacy mode", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSiblingAgents(store, [
      "2026-06-22T10:00:00.000Z",
      UNCANONICALIZABLE_EVENT,
    ]);
    await seedAgentEvent(
      store,
      "ev-sibling",
      "abandoned",
      "sibling",
      "2026-06-22T22:00:00.000Z"
    );

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const worker = await getAgent(store, "worker");
    assert.equal(
      worker?.ended_at,
      UNCANONICALIZABLE_EVENT,
      "legacy mode still folds only the agent's OWN events"
    );
  } finally {
    await close();
  }
});

test("ISS-6893: the corrected end lengthens the agent durations both aggregates report", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(
      store,
      "abandoned",
      SESSION_STATUS.ACTIVE,
      STALE_UPDATED_AT,
      STALE_UPDATED_AT,
      AGENT_STARTED_AT
    );
    await seedAgent(
      store,
      "worker",
      "abandoned",
      DESKTOP_AGENT_STATUS.RUNNING,
      AGENT_STARTED_AT,
      "main"
    );
    await seedAgentEvent(
      store,
      "ev-0",
      "abandoned",
      "worker",
      "2026-06-22T10:00:00.000Z"
    );
    await seedAgentEvent(
      store,
      "ev-1",
      "abandoned",
      "worker",
      "2026-06-22T09:30:00-05:00"
    );

    const { swept } = await sweepOrphanedSessions(prisma, NOW);
    assert.equal(swept, 1);

    const insights = await computeLocalInsights(
      prisma,
      InsightsSection.Agents,
      InsightsPeriod.Month,
      new Date(NOW)
    );
    const node = insights.charts.agentPipeline?.nodes.find(
      (row) => row.subagentType === "main"
    );
    assert.ok(node, "the swept agent's type is in the pipeline rollup");
    assert.equal(
      node.avgDuration,
      9.5 * 60 * 60,
      "avg_duration is the chronological span in seconds, not the shortened one"
    );

    const syncSource = createSqliteSessionSyncSource(prisma);
    assert.ok(
      syncSource.aggregateAnalytics,
      "the sqlite sync source implements the SQL analytics aggregate"
    );
    const analytics = await syncSource.aggregateAnalytics(
      {},
      emptyAttributionCache()
    );
    const group = analytics.byAgentType.find((row) => row.agentType === "main");
    assert.ok(group, "the swept agent's type is in the synced analytics");
    assert.equal(group.durationCount, 1);
    assert.equal(
      group.durationTotalMs,
      9.5 * 60 * 60 * 1000,
      "the duration total the cloud receives reflects the chronological end"
    );
  } finally {
    await close();
  }
});

async function seedSiblingAgents(
  store: Awaited<ReturnType<typeof openTestPrisma>>["db"],
  workerEventCreatedAts: readonly string[]
): Promise<void> {
  await seedSession(
    store,
    "abandoned",
    SESSION_STATUS.ACTIVE,
    STALE_UPDATED_AT
  );
  await seedAgent(
    store,
    "worker",
    "abandoned",
    DESKTOP_AGENT_STATUS.RUNNING,
    AGENT_STARTED_AT
  );
  await seedAgent(
    store,
    "sibling",
    "abandoned",
    DESKTOP_AGENT_STATUS.RUNNING,
    AGENT_STARTED_AT
  );
  for (const [index, createdAt] of workerEventCreatedAts.entries()) {
    await seedAgentEvent(
      store,
      `ev-own-${index}`,
      "abandoned",
      "worker",
      createdAt
    );
  }
}
