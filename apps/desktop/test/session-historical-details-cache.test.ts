import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Harness } from "@repo/lib/harness/types";
import { test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { createSqliteSessionStore } from "../src/main/database/read-stores.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION_ID = "historical-cache-session";
const STARTED_AT = "2026-06-20T10:00:00.000Z";

type DispatchState = {
  dispatches: number;
  onDispatch: ((dispatch: number) => void | Promise<void>) | null;
};

test("ISS-6199: an invalidation during cost decoration does not make the historical read return null", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTerminalSession(db);
    const state: DispatchState = { dispatches: 0, onDispatch: null };
    const store = createSqliteSessionStore(withDispatchHook(prisma, state));
    state.onDispatch = (dispatch) => {
      if (dispatch === 2) {
        store.invalidateHistoricalDetails();
      }
    };

    const historical = await store.getHistoricalWithDetails();

    assert.ok(
      Array.isArray(historical),
      "getHistoricalWithDetails returns an array, never the nulled memo field"
    );
    assert.equal(
      historical.length,
      1,
      "the rows it already read are still returned to the caller"
    );
  } finally {
    await close();
  }
});

test("ISS-6199: an invalidation during the historical query is not overwritten by the in-flight result", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTerminalSession(db);
    const state: DispatchState = { dispatches: 0, onDispatch: null };
    const store = createSqliteSessionStore(withDispatchHook(prisma, state));
    state.onDispatch = (dispatch) => {
      if (dispatch === 1) {
        store.invalidateHistoricalDetails();
      }
    };

    await store.getHistoricalWithDetails();
    const afterFirstRead = state.dispatches;
    await store.getHistoricalWithDetails();

    assert.ok(
      state.dispatches > afterFirstRead,
      "the invalidated read did not publish its stale rows, so the next read re-queries"
    );
  } finally {
    await close();
  }
});

test("ISS-6199: the PRODUCTION mutation path's invalidation is not overwritten by the in-flight result", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTerminalSession(db);
    const state: DispatchState = { dispatches: 0, onDispatch: null };
    const store = createSqliteSessionStore(withDispatchHook(prisma, state));
    state.onDispatch = async (dispatch) => {
      if (dispatch === 2) {
        await store.handleSessionMutation(SESSION_ID);
      }
    };

    const historical = await store.getHistoricalWithDetails();

    assert.ok(
      Array.isArray(historical),
      "the mutation-path invalidation does not make the read return the nulled memo"
    );
    const afterFirstRead = state.dispatches;
    await store.getHistoricalWithDetails();

    assert.ok(
      state.dispatches > afterFirstRead,
      "the mutation-path invalidation was honored, so the stale rows were not published"
    );
  } finally {
    await close();
  }
});

test("ISS-6199: an uninvalidated historical read is served from the memo", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedTerminalSession(db);
    const state: DispatchState = { dispatches: 0, onDispatch: null };
    const store = createSqliteSessionStore(withDispatchHook(prisma, state));

    await store.getHistoricalWithDetails();
    const afterFirstRead = state.dispatches;
    await store.getHistoricalWithDetails();

    assert.ok(
      afterFirstRead > 0,
      "the first read actually dispatched onto the pool"
    );
    assert.equal(
      state.dispatches,
      afterFirstRead,
      "the second read issued no further dispatches — the memo is what the test above proves is skipped"
    );
  } finally {
    await close();
  }
});

async function seedTerminalSession(db: {
  query: (sql: string, params?: unknown[]) => Promise<unknown>;
}): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, 'Historical Session', $2, $3, $3, $4)`,
    [SESSION_ID, SESSION_STATUS.INACTIVE, STARTED_AT, Harness.Claude]
  );
  await db.query(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, created_at)
       VALUES ($1, 'claude-sonnet-4-5', 300, 100, $2)`,
    [SESSION_ID, STARTED_AT]
  );
}

function withDispatchHook(
  prisma: DesktopPrisma,
  state: DispatchState
): DesktopPrisma {
  return {
    ...prisma,
    read: async (fn) => {
      state.dispatches += 1;
      await state.onDispatch?.(state.dispatches);
      return await prisma.read(fn);
    },
  };
}
