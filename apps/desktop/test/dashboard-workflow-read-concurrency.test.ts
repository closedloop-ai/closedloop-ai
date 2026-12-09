import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { createSqliteDashboardQueries } from "../src/main/database/dashboard-queries.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { deferred } from "./deferred.js";

const WORKFLOW_RAW_AGGREGATES = 3;
const FAILING_READ_DISPATCH = 1;
const FAILING_READ_MESSAGE = "workflow raw aggregate failed";
const MICROTASK_DRAIN_TURNS = 20;
const DRAIN_TEST_TIMEOUT_MS = 30_000;
const EARLY_ARRAY_FAILING_DISPATCH = 2;
const LATE_ARRAY_FAILING_DISPATCH = 3;
const EARLY_ARRAY_FAILURE_MESSAGE = "earlier aggregate in array order failed";
const LATE_ARRAY_FAILURE_MESSAGE = "later aggregate failed sooner in time";
const NOW = "2026-06-22T00:00:00.000Z";
const STARTED_AT = "2026-06-20T10:00:00.000Z";
const S1_UPDATED_AT = "2026-06-20T10:01:00.000Z";
const S2_UPDATED_AT = "2026-06-20T10:02:00.000Z";

function trackPeakReads(prisma: DesktopPrisma) {
  const state = { inFlight: 0, peak: 0, dispatches: 0 };
  const tracked: DesktopPrisma = {
    ...prisma,
    read: async (fn) => {
      state.inFlight += 1;
      state.dispatches += 1;
      state.peak = Math.max(state.peak, state.inFlight);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      try {
        return await prisma.read(fn);
      } finally {
        state.inFlight -= 1;
      }
    },
  };
  return { tracked, state };
}

function holdSiblingReads(prisma: DesktopPrisma) {
  const release = deferred();
  const batchDispatched = deferred();
  const state = { dispatches: 0, completed: 0, settled: false };
  const tracked: DesktopPrisma = {
    ...prisma,
    read: async (fn) => {
      state.dispatches += 1;
      if (state.dispatches >= WORKFLOW_RAW_AGGREGATES) {
        batchDispatched.resolve();
      }
      if (state.dispatches === FAILING_READ_DISPATCH) {
        throw new Error(FAILING_READ_MESSAGE);
      }
      await release.promise;
      const rows = await prisma.read(fn);
      state.completed += 1;
      return rows;
    },
  };
  return { tracked, state, release, batchDispatched };
}

function holdWithInvertedFailureOrder(prisma: DesktopPrisma) {
  const release = deferred();
  const batchDispatched = deferred();
  const state = { dispatches: 0 };
  const tracked: DesktopPrisma = {
    ...prisma,
    read: async (fn) => {
      state.dispatches += 1;
      const dispatch = state.dispatches;
      if (dispatch >= WORKFLOW_RAW_AGGREGATES) {
        batchDispatched.resolve();
      }
      if (dispatch === LATE_ARRAY_FAILING_DISPATCH) {
        throw new Error(LATE_ARRAY_FAILURE_MESSAGE);
      }
      await release.promise;
      if (dispatch === EARLY_ARRAY_FAILING_DISPATCH) {
        throw new Error(EARLY_ARRAY_FAILURE_MESSAGE);
      }
      return await prisma.read(fn);
    },
  };
  return { tracked, release, batchDispatched };
}

test("ISS-6501: getWorkflowData issues its independent raw aggregates concurrently", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-workflow-conc-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    for (const [id, updatedAt] of [
      ["s1", S1_UPDATED_AT],
      ["s2", S2_UPDATED_AT],
    ]) {
      await db.run(
        `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
         VALUES ($1, $1, $2, $3, $4, $5)`,
        id,
        "inactive",
        STARTED_AT,
        updatedAt,
        "claude"
      );
    }
    for (const [id, sessionId, parentId, type, subagentType] of [
      ["a1", "s1", null, "main", null],
      ["a2", "s1", "a1", "subagent", "worker"],
      ["a3", "s1", "a2", "subagent", "auditor"],
      ["a4", "s2", null, "main", null],
      ["a5", "s2", "a4", "subagent", "worker"],
    ]) {
      await db.run(
        `INSERT INTO agents (id, session_id, status, parent_agent_id, type, subagent_type)
         VALUES ($1, $2, 'completed', $3, $4, $5)`,
        id,
        sessionId,
        parentId,
        type,
        subagentType
      );
    }

    const { tracked, state } = trackPeakReads(db.prisma);
    const dashboard = createSqliteDashboardQueries(tracked);
    const workflow = await dashboard.getWorkflowData();

    assert.ok(
      state.dispatches >= WORKFLOW_RAW_AGGREGATES,
      `the probe needs the whole batch to have any power; saw ${state.dispatches} raw reads`
    );
    assert.ok(
      state.peak >= WORKFLOW_RAW_AGGREGATES,
      `the independent raw aggregates must be in flight together; peaked at ${state.peak} of ${state.dispatches}`
    );

    assert.equal(workflow.stats.avgDepth, 1.5);
    assert.equal(workflow.stats.avgDurationSec, 90);
    assert.deepEqual(
      workflow.orchestration.subagentTypes.map((row) => row.subagentType),
      ["worker", "auditor"]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6501: a failed raw aggregate drains its sibling reads before unwinding", {
  timeout: DRAIN_TEST_TIMEOUT_MS,
}, async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "dashboard-workflow-drain-")
  );
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    const { tracked, state, release, batchDispatched } = holdSiblingReads(
      db.prisma
    );
    const dashboard = createSqliteDashboardQueries(tracked);

    const call = dashboard.getWorkflowData();
    const observed = call.then(
      () => {
        state.settled = true;
      },
      () => {
        state.settled = true;
      }
    );

    await batchDispatched.promise;
    for (let turn = 0; turn < MICROTASK_DRAIN_TURNS; turn += 1) {
      await Promise.resolve();
    }
    assert.equal(
      state.settled,
      false,
      "the op must stay pending — and so keep its lane permit — while sibling reads are still on the pool"
    );

    release.resolve();
    await assert.rejects(call, { message: FAILING_READ_MESSAGE });
    await observed;
    assert.equal(
      state.completed,
      WORKFLOW_RAW_AGGREGATES - 1,
      "every sibling read must have settled before the op rejected"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6501: the drained batch rethrows the first failure in array order", {
  timeout: DRAIN_TEST_TIMEOUT_MS,
}, async () => {
  const dir = await mkdtemp(
    path.join(os.tmpdir(), "dashboard-workflow-order-")
  );
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    const { tracked, release, batchDispatched } = holdWithInvertedFailureOrder(
      db.prisma
    );
    const dashboard = createSqliteDashboardQueries(tracked);

    const call = dashboard.getWorkflowData();
    const observed = call.then(
      () => undefined,
      () => undefined
    );

    await batchDispatched.promise;
    release.resolve();
    await assert.rejects(call, {
      message: EARLY_ARRAY_FAILURE_MESSAGE,
    });
    await observed;
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
