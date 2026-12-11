import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AUTONOMY_FORMULA_VERSION } from "@repo/lib/session-trace/autonomy";
import { test } from "vitest";
import {
  buildAgentComponentSyncSourceKey,
  buildAgentSessionSyncSourceKey,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { autonomyFormulaCursorIsStale } from "../src/main/database/sync-cursor-state.js";

const CURRENT_STATE = {
  observedTopUpdatedAt: "2026-06-08T12:05:00.000Z",
  observedIdsAtTopUpdatedAt: ["a", "b"],
  deadLetteredIds: ["dead-1"],
};

async function seedDeadLetteredRow(
  db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>,
  sourceKey: string
): Promise<void> {
  await db.syncSource.enqueueOutboxEntries?.(sourceKey, [
    { externalSessionId: "dead-1", syncClass: "backfill" },
  ]);
  await db.syncSource.markOutboxDeadLettered?.(
    sourceKey,
    "dead-1",
    "oversized",
    3
  );
}

async function withDatabase(
  run: (
    db: Awaited<ReturnType<typeof openSqliteAgentDatabase>>
  ) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "autonomy-backfill-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => "2026-06-07T12:00:00.000Z",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("a cursor persisted under the current formula resumes normally", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("org:user:target");
    await seedDeadLetteredRow(db, sourceKey);
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);

    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey),
      CURRENT_STATE
    );
  });
});

test("a cursor stamped under a superseded formula loads with its watermark cleared", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("org:user:target");
    await seedDeadLetteredRow(db, sourceKey);
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sync_state SET autonomy_formula_version = NULL WHERE source_key = ?",
        sourceKey
      )
    );

    const loaded = await db.syncSource.loadSyncState?.(sourceKey);

    assert.equal(loaded?.observedTopUpdatedAt, null);
    assert.deepEqual(loaded?.observedIdsAtTopUpdatedAt, []);
    assert.deepEqual(loaded?.deadLetteredIds, []);
  });
});

test("the formula reset durably re-pends dead-lettered rows so a crash cannot strand them", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("org:user:target");
    await db.syncSource.enqueueOutboxEntries?.(sourceKey, [
      { externalSessionId: "stranded", syncClass: "backfill" },
      { externalSessionId: "healthy", syncClass: "backfill" },
    ]);
    await db.syncSource.markOutboxDeadLettered?.(
      sourceKey,
      "stranded",
      "oversized",
      3
    );
    assert.deepEqual(await db.syncSource.loadPendingOutboxIds?.(sourceKey), [
      "healthy",
    ]);
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sync_state SET autonomy_formula_version = NULL WHERE source_key = ?",
        sourceKey
      )
    );

    await db.syncSource.loadSyncState?.(sourceKey);

    assert.deepEqual(
      (await db.syncSource.loadPendingOutboxIds?.(sourceKey))?.sort(),
      ["healthy", "stranded"]
    );
    const retryState =
      await db.syncSource.loadPendingSessionOutboxEngineState?.(sourceKey);
    assert.equal(
      retryState?.some((entry) => entry.id === "stranded"),
      false
    );

    await seedDeadLetteredRow(db, sourceKey);
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey),
      CURRENT_STATE
    );
    assert.equal(
      (await db.syncSource.loadPendingOutboxIds?.(sourceKey))?.includes(
        "stranded"
      ),
      true
    );
  });
});

test("the re-walk fires once: the next persist re-stamps and the cursor resumes", async () => {
  await withDatabase(async (db) => {
    const sourceKey = buildAgentSessionSyncSourceKey("org:user:target");
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sync_state SET autonomy_formula_version = NULL WHERE source_key = ?",
        sourceKey
      )
    );
    assert.equal(
      (await db.syncSource.loadSyncState?.(sourceKey))?.observedTopUpdatedAt,
      null
    );

    await seedDeadLetteredRow(db, sourceKey);
    await db.syncSource.advanceSyncState?.(sourceKey, CURRENT_STATE);

    assert.deepEqual(
      await db.syncSource.loadSyncState?.(sourceKey),
      CURRENT_STATE
    );
  });
});

test("a stale stamp on a non-session lane does NOT reset that lane's cursor", async () => {
  await withDatabase(async (db) => {
    const componentKey = buildAgentComponentSyncSourceKey("org:user:target");
    await db.syncSource.advanceSyncState?.(componentKey, CURRENT_STATE);
    await db.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sync_state SET autonomy_formula_version = NULL WHERE source_key = ?",
        componentKey
      )
    );

    assert.deepEqual(
      await db.syncSource.loadSyncState?.(componentKey),
      CURRENT_STATE
    );
  });
});

test("autonomyFormulaCursorIsStale discriminates by lane and version", () => {
  const sessionKey = buildAgentSessionSyncSourceKey("org:user:target");
  const componentKey = buildAgentComponentSyncSourceKey("org:user:target");

  assert.equal(autonomyFormulaCursorIsStale(sessionKey, null), true);
  assert.equal(
    autonomyFormulaCursorIsStale(sessionKey, AUTONOMY_FORMULA_VERSION - 1),
    true
  );
  assert.equal(
    autonomyFormulaCursorIsStale(sessionKey, AUTONOMY_FORMULA_VERSION),
    false
  );
  assert.equal(autonomyFormulaCursorIsStale(componentKey, null), false);
  assert.equal(
    autonomyFormulaCursorIsStale("agent_sessions_other:target", null),
    false
  );
});
