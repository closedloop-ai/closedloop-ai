import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { SLOW_IMPORT_GROUP_LOG_PREFIX } from "../src/main/database/import-group-telemetry.js";
import type { WriteSerializer } from "../src/main/database/prisma-client.js";
import { createSqliteTokenUsageStore } from "../src/main/database/read-stores.js";
import { createSqliteImporter } from "../src/main/database/write-core.js";
import {
  createWriteQueue,
  type WriteQueue,
  WriteQueueCancelOutcome,
  type WriteQueueTaskToken,
} from "../src/main/database/write-queue.js";
import { deferred } from "./deferred.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-07-10T12:00:00.000Z";
const EVICTION_REPORT_TIMEOUT_MS = 30_000;
const EVICTED_EVENTS_GROUP_RE = /evicted=events/;
const STARTED_AT = "2026-07-01T12:00:00.000Z";
const ASSISTANT_TS = "2026-07-01T12:03:00.000Z";
const ENDED_AT = "2026-07-01T12:05:30.000Z";
const OLD_FILE_MTIME_MS = Date.parse("2026-07-01T12:00:00.000Z");

function fixture(sessionId: string): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/sandbox/project",
    model: "claude-opus-4-5",
    startedAt: STARTED_AT,
    endedAt: ENDED_AT,
    fileModifiedAt: OLD_FILE_MTIME_MS,
    userMessages: 1,
    assistantMessages: 1,
    messages: [{ role: "assistant", timestamp: ASSISTANT_TS, text: "hello" }],
    tokensByModel: { "claude-opus-4-5": { input: 10, output: 5 } },
    toolUses: [{ name: "read_file", timestamp: ASSISTANT_TS }],
  });
}

async function readOutboxDataRevisions(
  h: OpenTestPrisma,
  sessionId: string
): Promise<number[]> {
  const rows = await h.prisma.client.$queryRawUnsafe<
    Array<{ data_revision: number }>
  >(
    "SELECT data_revision FROM agent_component_invocation_sync_outbox WHERE external_session_id = $1",
    sessionId
  );
  return rows.map((row) => Number(row.data_revision));
}

async function readDataRevision(
  h: OpenTestPrisma,
  sessionId: string
): Promise<number | null> {
  const rows = await h.prisma.client.$queryRawUnsafe<
    Array<{ data_revision: number }>
  >("SELECT data_revision FROM sessions WHERE id = $1", sessionId);
  const raw = rows[0]?.data_revision;
  return raw == null ? null : Number(raw);
}

function importerFor(
  h: OpenTestPrisma,
  queue: Pick<WriteQueue, "cancel">,
  log: (message: string) => void = () => {}
): ReturnType<typeof createSqliteImporter> {
  const tokenUsage = createSqliteTokenUsageStore(h.prisma);
  return createSqliteImporter(h.prisma, tokenUsage, {
    detectBillingMode: () => "metered_api",
    now: () => NOW,
    log,
    cancelInFlightWrite: (sessionId, reason) => queue.cancel(sessionId, reason),
  });
}

test("ISS-4572 (R2): a clean import ends SEALED at the current effectiveDataRevision()", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4572-seal-clean-"));
  const queue = createWriteQueue();
  const h = await openTestPrisma(queue);
  try {
    const importer = importerFor(h, queue);
    const result = await importer.importSession(fixture("clean-1"), "claude");
    assert.equal(result.skipped, false);
    assert.equal(
      await readDataRevision(h, "clean-1"),
      effectiveDataRevision(),
      "a clean import seals the real revision"
    );
    const outboxRevisions = await readOutboxDataRevisions(h, "clean-1");
    assert.ok(
      outboxRevisions.length > 0,
      "the import materialized at least one invocation-sync outbox row"
    );
    for (const revision of outboxRevisions) {
      assert.equal(
        revision,
        effectiveDataRevision(),
        "the outbox row is stamped at the sealed effectiveDataRevision(), never the pending sentinel"
      );
    }
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4572 (R2): an import whose later group is EVICTED is left at the PENDING sentinel (no orphan at current revision)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4572-seal-evict-"));
  const sessionId = "evicted-mid-import";

  const inner = createWriteQueue();
  let targetWriteCount = 0;
  const laterGroupAtHead = deferred<void>();
  const releaseLaterGroup = deferred<void>();
  const wrapper: WriteSerializer & Pick<WriteQueue, "cancel"> = {
    run<T>(fn: () => Promise<T>, token?: WriteQueueTaskToken): Promise<T> {
      if (token !== sessionId) {
        return inner.run(fn, token);
      }
      targetWriteCount += 1;
      if (targetWriteCount === 2) {
        return inner.run(async () => {
          laterGroupAtHead.resolve();
          await releaseLaterGroup.promise;
          return fn();
        }, token);
      }
      return inner.run(fn, token);
    },
    cancel: (token, reason) => inner.cancel(token, reason),
  };

  const h = await openTestPrisma(wrapper);
  try {
    const importer = importerFor(h, wrapper);
    const importDone = importer.importSession(fixture(sessionId), "claude");

    await laterGroupAtHead.promise;
    const evicted = importer.cancelInFlightWrite?.(sessionId);
    assert.equal(
      evicted,
      WriteQueueCancelOutcome.Running,
      "the session's own in-flight write was evicted"
    );
    releaseLaterGroup.resolve();
    const result = await importDone;
    assert.equal(
      result.incomplete,
      true,
      "an evicted group marks the import incomplete (re-import next pass)"
    );

    assert.equal(
      await readDataRevision(h, sessionId),
      DATA_REVISION_IMPORT_PENDING,
      "an evicted import is left at the pending sentinel, never the current revision"
    );
    assert.notEqual(
      await readDataRevision(h, sessionId),
      effectiveDataRevision(),
      "the orphaned-at-current-revision hazard cannot occur"
    );
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-4572 (R2): re-importing a sentinel-stamped session heals it back to the current revision", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss4572-seal-heal-"));
  const sessionId = "heal-after-sentinel";
  const queue = createWriteQueue();
  const h = await openTestPrisma(queue);
  try {
    const importer = importerFor(h, queue);
    await importer.importSession(fixture(sessionId), "claude");
    await h.prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE sessions SET data_revision = $1 WHERE id = $2",
        DATA_REVISION_IMPORT_PENDING,
        sessionId
      )
    );
    assert.equal(
      await readDataRevision(h, sessionId),
      DATA_REVISION_IMPORT_PENDING
    );

    await importer.importSession(fixture(sessionId), "claude");
    assert.equal(
      await readDataRevision(h, sessionId),
      effectiveDataRevision(),
      "a re-import heals a sentinel-stamped row to the current revision"
    );
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-6003: an evicted import stops queuing groups and still names the evicted one", {
  timeout: EVICTION_REPORT_TIMEOUT_MS,
}, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6003-evict-report-"));
  const sessionId = "evicted-names-the-group";

  const inner = createWriteQueue();
  let targetWriteCount = 0;
  const laterGroupAtHead = deferred<void>();
  const releaseLaterGroup = deferred<void>();
  const wrapper: WriteSerializer & Pick<WriteQueue, "cancel"> = {
    run<T>(fn: () => Promise<T>, token?: WriteQueueTaskToken): Promise<T> {
      if (token !== sessionId) {
        return inner.run(fn, token);
      }
      targetWriteCount += 1;
      if (targetWriteCount === 2) {
        return inner.run(async () => {
          laterGroupAtHead.resolve();
          await releaseLaterGroup.promise;
          return fn();
        }, token);
      }
      return inner.run(fn, token);
    },
    cancel: (token, reason) => inner.cancel(token, reason),
  };

  const lines: string[] = [];
  const h = await openTestPrisma(wrapper);
  try {
    const importer = importerFor(h, wrapper, (message) => lines.push(message));
    const importDone = importer.importSession(fixture(sessionId), "claude");

    await laterGroupAtHead.promise;
    assert.equal(
      importer.cancelInFlightWrite?.(sessionId),
      WriteQueueCancelOutcome.Running,
      "the session's own in-flight write was evicted"
    );

    const result = await importDone;

    assert.equal(
      result.incomplete,
      true,
      "an evicted group still marks the import incomplete"
    );
    assert.equal(
      targetWriteCount,
      2,
      "the gate and the evicted group are the only writes queued — nothing more after the eviction"
    );
    const report = lines.find((line) =>
      line.startsWith(SLOW_IMPORT_GROUP_LOG_PREFIX)
    );
    assert.ok(report, "the import emitted the ISS-6003 group report");
    assert.match(
      report,
      EVICTED_EVENTS_GROUP_RE,
      "the report names the group that was holding the writer"
    );
    assert.equal(
      await readDataRevision(h, sessionId),
      DATA_REVISION_IMPORT_PENDING,
      "skipping the remaining groups still leaves the row at the pending sentinel"
    );
  } finally {
    releaseLaterGroup.resolve();
    await inner.drain();
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});
