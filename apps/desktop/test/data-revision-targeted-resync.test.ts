import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { describe, test } from "vitest";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { resolveRebuildSyncComputeTargetId } from "../src/main/dashboard/rebuild-sync-compute-target.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  fakeCollector,
  makePopulatedSession as makeSession,
} from "./normalized-session-test-utils.js";

const STALE_REVISION = 1;
const IMPORT_ENDED_AT = "2026-06-07T10:05:00.000Z";
const STALE_WATERMARK = "2026-06-07T11:00:00.000Z";
const REBUILD_CLOCK = "2026-06-07T12:00:00.000Z";

async function readSessionRow(
  db: Awaited<ReturnType<typeof openTestDb>>,
  id: string
): Promise<{ data_revision: number; updated_at: string }> {
  const [row] = await db.prisma.client.$queryRawUnsafe<
    { data_revision: number; updated_at: string }[]
  >("SELECT data_revision, updated_at FROM sessions WHERE id = $1", id);
  return row;
}

describe("FEA-3659 Part 1 — split change-gate (rebuild is a true no-op when unchanged)", () => {
  test("(a) revision-only bump with byte-identical payload does NOT bump updated_at and is not in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3659-noop-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    try {
      const session = makeSession({
        sessionId: "noop-session",
        endedAt: IMPORT_ENDED_AT,
      });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        "noop-session"
      );
      const before = await readSessionRow(db, "noop-session");
      assert.equal(before.data_revision, STALE_REVISION);
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/noop.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => "noop-session",
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1, "row was re-derived");
      assert.deepEqual(summary.changedSessionIds, []);

      const after = await readSessionRow(db, "noop-session");
      assert.equal(after.data_revision, effectiveDataRevision());
      assert.equal(after.updated_at, before.updated_at);
      assert.equal(after.updated_at, STALE_WATERMARK);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(b) a genuine content change bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3659-changed-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    try {
      const original = makeSession({
        sessionId: "changed-session",
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
      });
      await db.importer.importSession(original, "claude");
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        "changed-session"
      );
      const before = await readSessionRow(db, "changed-session");
      assert.equal(before.updated_at, STALE_WATERMARK);

      const rederived = makeSession({
        sessionId: "changed-session",
        endedAt: IMPORT_ENDED_AT,
        userMessages: 7,
      });
      const collector = fakeCollector("claude", {
        sources: ["/fake/changed.jsonl"],
        parse: () => Promise.resolve([rederived]),
        sessionIdForSource: () => "changed-session",
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(summary.changedSessionIds, ["changed-session"]);

      const after = await readSessionRow(db, "changed-session");
      assert.equal(after.data_revision, effectiveDataRevision());
      assert.notEqual(after.updated_at, before.updated_at);
      assert.equal(after.updated_at, REBUILD_CLOCK);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(f) a child-projection change with a byte-identical metadata blob bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3659-childchg-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    try {
      const session = makeSession({
        sessionId: "child-changed-session",
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
      });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE agents SET metadata = $1 WHERE session_id = $2",
        JSON.stringify({ tamperedProjection: true }),
        "child-changed-session"
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        "child-changed-session"
      );
      const before = await readSessionRow(db, "child-changed-session");
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/child.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => "child-changed-session",
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(summary.changedSessionIds, ["child-changed-session"]);

      const after = await readSessionRow(db, "child-changed-session");
      assert.equal(after.data_revision, effectiveDataRevision());
      assert.equal(after.updated_at, REBUILD_CLOCK);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(g) a re-tiled activity segment with a byte-identical metadata blob bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea4010-segchg-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    try {
      const session = makeSession({
        sessionId: "segment-changed-session",
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
      });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE session_activity_segments SET phase = $1, version = $2 WHERE session_id = $3",
        ACTIVITY_PHASE.Implement,
        1,
        "segment-changed-session"
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        "segment-changed-session"
      );
      const before = await readSessionRow(db, "segment-changed-session");
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/segment.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => "segment-changed-session",
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(summary.changedSessionIds, ["segment-changed-session"]);

      const after = await readSessionRow(db, "segment-changed-session");
      assert.equal(after.data_revision, effectiveDataRevision());
      assert.equal(after.updated_at, REBUILD_CLOCK);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(h) an EQUAL-LENGTH work_item_ref swap bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea4010-refswap-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    const sessionId = "ref-swap-session";
    try {
      const session = makeSession({
        sessionId,
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
        messages: [
          {
            role: "human",
            timestamp: "2026-06-07T10:00:30.000Z",
            text: "work on FEA-2108",
          },
        ],
      });
      await db.importer.importSession(session, "claude");
      const [imported] = await db.prisma.client.$queryRawUnsafe<
        { work_item_ref: string | null }[]
      >(
        "SELECT work_item_ref FROM session_activity_segments WHERE session_id = $1",
        sessionId
      );
      assert.equal(
        imported?.work_item_ref,
        "FEA-2108",
        "precondition: the import must resolve a non-null ref"
      );
      await db.run(
        "UPDATE session_activity_segments SET work_item_ref = $1 WHERE session_id = $2",
        "PLN-1095",
        sessionId
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        sessionId
      );
      const before = await readSessionRow(db, sessionId);
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/ref-swap.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => sessionId,
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(
        summary.changedSessionIds,
        [sessionId],
        "an equal-length ref swap must reach the cloud"
      );
      const after = await readSessionRow(db, sessionId);
      assert.equal(after.updated_at, REBUILD_CLOCK);
      const [restamped] = await db.prisma.client.$queryRawUnsafe<
        { work_item_ref: string | null }[]
      >(
        "SELECT work_item_ref FROM session_activity_segments WHERE session_id = $1",
        sessionId
      );
      assert.equal(restamped?.work_item_ref, "FEA-2108");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(i) an EQUAL-LENGTH segment-boundary change bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss4591-boundary-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    const sessionId = "boundary-swap-session";
    try {
      const session = makeSession({
        sessionId,
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
      });
      await db.importer.importSession(session, "claude");
      const [imported] = await db.prisma.client.$queryRawUnsafe<
        { rowid: number; end_ms: number | bigint }[]
      >(
        "SELECT rowid, end_ms FROM session_activity_segments WHERE session_id = $1 ORDER BY rowid LIMIT 1",
        sessionId
      );
      assert.ok(imported, "precondition: the import produced a segment");
      const originalEndMs = String(imported.end_ms);
      const tamperedEndMs = `${originalEndMs.slice(0, -1)}${
        originalEndMs.endsWith("7") ? "3" : "7"
      }`;
      assert.equal(
        tamperedEndMs.length,
        originalEndMs.length,
        "precondition: the tampered boundary must be the same width"
      );
      assert.notEqual(tamperedEndMs, originalEndMs);
      await db.run(
        "UPDATE session_activity_segments SET end_ms = $1 WHERE rowid = $2",
        Number(tamperedEndMs),
        imported.rowid
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        sessionId
      );
      const before = await readSessionRow(db, sessionId);
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/boundary.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => sessionId,
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(
        summary.changedSessionIds,
        [sessionId],
        "an equal-length segment-boundary change must reach the cloud"
      );
      const after = await readSessionRow(db, sessionId);
      assert.equal(after.updated_at, REBUILD_CLOCK);
      const [restamped] = await db.prisma.client.$queryRawUnsafe<
        { end_ms: number | bigint }[]
      >(
        "SELECT end_ms FROM session_activity_segments WHERE rowid = $1",
        imported.rowid
      );
      assert.equal(
        String(restamped?.end_ms),
        originalEndMs,
        "the rebuild restored the correctly-derived boundary"
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("FEA-3419 stale rows rebuild to typed TTL cost once and expose an ISO sync watermark", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3419-revision-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    const sessionId = "ttl-revision-session";
    const oneHourTokens = 90_091;
    type UsageRow = {
      cache_write_5m_tokens: number | bigint | null;
      cache_write_1h_tokens: number | bigint | null;
      cost_usd_estimated: number | null;
    };
    const readUsage = async (): Promise<UsageRow> => {
      const [row] = await db.prisma.client.$queryRawUnsafe<UsageRow[]>(
        `SELECT cache_write_5m_tokens, cache_write_1h_tokens,
                cost_usd_estimated
         FROM token_usage WHERE session_id = $1`,
        sessionId
      );
      assert.ok(row);
      return row;
    };
    const session = (withTtl: boolean) =>
      makeSession({
        sessionId,
        model: "claude-fable-5",
        endedAt: IMPORT_ENDED_AT,
        tokensByModel: {
          "claude-fable-5": {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: oneHourTokens,
            ...(withTtl
              ? { cacheWriteTtl: { fiveM: 0, oneH: oneHourTokens } }
              : {}),
          },
        },
        tokenSeries: [],
      });

    try {
      await db.importer.importSession(session(false), "claude");
      const before = await readUsage();
      assert.equal(before.cache_write_5m_tokens, null);
      assert.equal(before.cache_write_1h_tokens, null);
      assert.ok(
        Math.abs(Number(before.cost_usd_estimated) - 1.126_137_5) < 1e-9
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        effectiveDataRevision() - 1,
        STALE_WATERMARK,
        sessionId
      );

      const collector = fakeCollector("claude", {
        sources: ["/fake/ttl-revision.jsonl"],
        parse: () => Promise.resolve([session(true)]),
        sessionIdForSource: () => sessionId,
      });
      const first = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });
      assert.equal(first.rebuilt, 1);
      assert.deepEqual(first.changedSessionIds, [sessionId]);

      const after = await readUsage();
      assert.equal(Number(after.cache_write_5m_tokens), 0);
      assert.equal(Number(after.cache_write_1h_tokens), oneHourTokens);
      assert.ok(Math.abs(Number(after.cost_usd_estimated) - 1.801_82) < 1e-9);
      const rebuiltSession = await readSessionRow(db, sessionId);
      assert.equal(rebuiltSession.data_revision, effectiveDataRevision());
      assert.equal(rebuiltSession.updated_at, REBUILD_CLOCK);

      const visibleToSync = await db.syncSource.listUpdatedSessionCursorRows(
        REBUILD_CLOCK,
        []
      );
      assert.deepEqual(visibleToSync, [
        {
          id: sessionId,
          updated_at: REBUILD_CLOCK,
          created_at: session(true).startedAt,
        },
      ]);

      const second = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });
      assert.equal(second.staleTotal, 0);
      assert.equal(second.rebuilt, 0);
      assert.deepEqual(second.changedSessionIds, []);
      assert.deepEqual(await readUsage(), after);
      assert.deepEqual(await readSessionRow(db, sessionId), rebuiltSession);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(j) a corrected last_activity_at with a byte-identical metadata blob bumps updated_at and IS in the changed set", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss5497-lastact-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    const sessionId = "last-activity-changed-session";
    try {
      const session = makeSession({
        sessionId,
        endedAt: IMPORT_ENDED_AT,
        userMessages: 1,
      });
      await db.importer.importSession(session, "claude");
      await db.run(
        "UPDATE sessions SET last_activity_at = $1 WHERE id = $2",
        "2026-06-01T00:00:00.000Z",
        sessionId
      );
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id = $3",
        STALE_REVISION,
        STALE_WATERMARK,
        sessionId
      );
      const before = await readSessionRow(db, sessionId);
      assert.equal(before.updated_at, STALE_WATERMARK);

      const collector = fakeCollector("claude", {
        sources: ["/fake/last-activity.jsonl"],
        parse: () => Promise.resolve([session]),
        sessionIdForSource: () => sessionId,
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 1);
      assert.deepEqual(summary.changedSessionIds, [sessionId]);

      const after = await readSessionRow(db, sessionId);
      assert.equal(after.data_revision, effectiveDataRevision());
      assert.equal(after.updated_at, REBUILD_CLOCK);
      const [row] = await db.prisma.client.$queryRawUnsafe<
        { last_activity_at: string }[]
      >("SELECT last_activity_at FROM sessions WHERE id = $1", sessionId);
      assert.notEqual(row.last_activity_at, "2026-06-01T00:00:00.000Z");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("FEA-3659 Part 2 — targeted enqueue + cursor survival (no stranding, no corpus re-walk)", () => {
  test("(c)+(d) mixed corpus: only genuinely-changed rows enqueue; cursor survives the bump", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3659-e2e-"));
    const db = await openTestDb(dir, { now: () => REBUILD_CLOCK });
    const computeTargetId = "org:user:target-e2e";
    const sourceKey = buildAgentSessionSyncSourceKey(computeTargetId);
    try {
      const ids = [
        "s-unchanged-1",
        "s-unchanged-2",
        "s-changed-1",
        "s-changed-2",
      ];
      for (const id of ids) {
        await db.importer.importSession(
          makeSession({
            sessionId: id,
            endedAt: IMPORT_ENDED_AT,
            userMessages: 1,
          }),
          "claude"
        );
      }
      await db.run(
        "UPDATE sessions SET data_revision = $1, updated_at = $2 WHERE id IN ($3, $4, $5, $6)",
        STALE_REVISION,
        STALE_WATERMARK,
        ...ids
      );

      const persistedState = {
        observedTopUpdatedAt: "2026-06-07T09:00:00.000Z",
        observedIdsAtTopUpdatedAt: ["s-unchanged-1"],
        deadLetteredIds: [] as string[],
      };
      await db.syncSource.advanceSyncState?.(sourceKey, persistedState);
      await db.run(
        "UPDATE sync_state SET data_revision = $1 WHERE source_key = $2",
        STALE_REVISION,
        sourceKey
      );

      const loaded = await db.syncSource.loadSyncState?.(sourceKey);
      assert.deepEqual(loaded, persistedState, "cursor survives revision bump");

      const collector = fakeCollector("claude", {
        sources: ids.map((id) => `/fake/${id}.jsonl`),
        parse: (source) => {
          const id = path.basename(source, ".jsonl");
          const changed = id.startsWith("s-changed");
          return Promise.resolve([
            makeSession({
              sessionId: id,
              endedAt: IMPORT_ENDED_AT,
              userMessages: changed ? 9 : 1,
            }),
          ]);
        },
        sessionIdForSource: (source) => path.basename(source, ".jsonl"),
      });
      const summary = await runDataRevisionRebuild({
        collectors: [collector],
        db,
      });

      assert.equal(summary.rebuilt, 4, "all four re-derived");
      assert.deepEqual(summary.changedSessionIds.toSorted(), [
        "s-changed-1",
        "s-changed-2",
      ]);

      await db.syncSource.enqueueOutboxEntries?.(
        sourceKey,
        summary.changedSessionIds.map((externalSessionId) => ({
          externalSessionId,
          syncClass: "backfill" as const,
        }))
      );

      const pending = await db.syncSource.loadPendingOutboxIds?.(sourceKey);
      assert.deepEqual(
        pending?.toSorted(),
        ["s-changed-1", "s-changed-2"],
        "only the changed ids are durably enqueued for sync"
      );

      for (const id of ids) {
        const row = await readSessionRow(db, id);
        assert.equal(row.data_revision, effectiveDataRevision());
        if (id.startsWith("s-changed")) {
          assert.equal(row.updated_at, REBUILD_CLOCK);
        } else {
          assert.equal(row.updated_at, STALE_WATERMARK);
        }
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("(e) enqueue is idempotent and crash-safe: re-enqueue is a no-op upsert and never resurrects a dead-lettered row", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fea3659-idem-"));
    const db = await openTestDb(dir);
    const sourceKey = buildAgentSessionSyncSourceKey("org:user:target-idem");
    try {
      const changed = ["c-1", "c-2"];
      const entries = changed.map((externalSessionId) => ({
        externalSessionId,
        syncClass: "backfill" as const,
      }));

      await db.syncSource.enqueueOutboxEntries?.(sourceKey, entries);
      await db.run(
        "UPDATE agent_session_sync_outbox SET status = $1 WHERE source_key = $2 AND external_session_id = $3",
        OutboxStatus.DeadLettered,
        sourceKey,
        "c-1"
      );

      await db.syncSource.enqueueOutboxEntries?.(sourceKey, entries);

      const pending = await db.syncSource.loadPendingOutboxIds?.(sourceKey);
      assert.deepEqual(
        pending,
        ["c-2"],
        "re-enqueue does not duplicate or resurrect"
      );

      const [deadRow] = await db.prisma.client.$queryRawUnsafe<
        { status: string }[]
      >(
        "SELECT status FROM agent_session_sync_outbox WHERE source_key = $1 AND external_session_id = $2",
        sourceKey,
        "c-1"
      );
      assert.equal(deadRow.status, OutboxStatus.DeadLettered);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("FEA-3659 Part 3 — offline → no enqueue (honor the offline/no-op contract)", () => {
  test("offline (getSyncComputeTargetId → null) resolves to null even when the stale getComputeTargetId still has a value", () => {
    const resolved = resolveRebuildSyncComputeTargetId({
      getSyncComputeTargetId: () => null,
      getComputeTargetId: () => "org:user:stale-last-known",
    });
    assert.equal(
      resolved,
      null,
      "offline must resolve to null, never the stale lastComputeTargetId"
    );
  });

  test("online (getSyncComputeTargetId → id) resolves to the live target so the enqueue keys the same source as the sync service reads", () => {
    const resolved = resolveRebuildSyncComputeTargetId({
      getSyncComputeTargetId: () => "org:user:live-target",
      getComputeTargetId: () => "org:user:stale-last-known",
    });
    assert.equal(resolved, "org:user:live-target");
    assert.equal(
      buildAgentSessionSyncSourceKey(resolved as string),
      buildAgentSessionSyncSourceKey("org:user:live-target")
    );
  });

  test("legacy caller (no online-aware getter wired) falls back to getComputeTargetId", () => {
    const resolved = resolveRebuildSyncComputeTargetId({
      getComputeTargetId: () => "org:user:legacy",
    });
    assert.equal(resolved, "org:user:legacy");
  });
});
