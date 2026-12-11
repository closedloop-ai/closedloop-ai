import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { DATA_REVISION_IMPORT_PENDING } from "../src/main/collectors/engine/data-revision.js";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { ImportFailureLogPrefix } from "../src/main/database/import-log-messages.js";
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

const NOW = "2026-11-16T12:00:00.000Z";
const TIMESTAMP = "2026-11-16T11:03:00.000Z";
const EVICTION_TIMEOUT_MS = 30_000;

describe("ISS-14255: ImportResult.sealed", () => {
  it("is true when the seal committed, and absent on a byte-identical re-import", async () => {
    const queue = createWriteQueue();
    const h = await openTestPrisma(queue);
    try {
      const importer = importerFor(h, queue);
      const first = await importer.importSession(fixture("clean"), "claude");
      assert.equal(first.sealed, true);
      assert.equal(await readDataRevision(h, "clean"), effectiveDataRevision());

      const again = await importer.importSession(fixture("clean"), "claude");
      assert.equal(again.sealed, undefined);
    } finally {
      await h.close();
    }
  });

  it(
    "is absent when activity_metrics is evicted: the seal is skipped and the row stays at the sentinel",
    async () => {
      const calibration = createCountingQueue("calibration");
      const calibrated = await openTestPrisma(calibration.serializer);
      let writesPerImport: number;
      try {
        const result = await importerFor(
          calibrated,
          calibration.serializer
        ).importSession(fixture("calibration"), "claude");
        assert.equal(result.sealed, true);
        writesPerImport = calibration.count();
      } finally {
        await calibrated.close();
      }

      const sessionId = "evicted-at-metrics";
      const target = createCountingQueue(sessionId, writesPerImport - 1);
      const h = await openTestPrisma(target.serializer);
      const logged: string[] = [];
      try {
        const importer = importerFor(h, target.serializer, (line) =>
          logged.push(line)
        );
        const done = importer.importSession(fixture(sessionId), "claude");
        await target.parkedAtHead.promise;
        assert.equal(
          importer.cancelInFlightWrite?.(sessionId),
          WriteQueueCancelOutcome.Running
        );
        target.releaseParked.resolve();
        const result = await done;

        assert.ok(
          logged.some((line) =>
            line.startsWith(ImportFailureLogPrefix.ActivityMetrics)
          ),
          `activity_metrics was the evicted group (log: ${logged.join(" | ")})`
        );
        assert.equal(result.sealed, undefined);
        assert.equal(
          await readDataRevision(h, sessionId),
          DATA_REVISION_IMPORT_PENDING
        );
      } finally {
        await h.close();
      }
    },
    EVICTION_TIMEOUT_MS
  );
});

function createCountingQueue(
  sessionId: string,
  parkAt?: number
): {
  serializer: WriteSerializer & Pick<WriteQueue, "cancel">;
  count: () => number;
  parkedAtHead: ReturnType<typeof deferred<void>>;
  releaseParked: ReturnType<typeof deferred<void>>;
} {
  const inner = createWriteQueue();
  let writes = 0;
  const parkedAtHead = deferred<void>();
  const releaseParked = deferred<void>();
  return {
    serializer: {
      run<T>(fn: () => Promise<T>, token?: WriteQueueTaskToken): Promise<T> {
        if (token !== sessionId) {
          return inner.run(fn, token);
        }
        writes += 1;
        if (writes === parkAt) {
          return inner.run(async () => {
            parkedAtHead.resolve();
            await releaseParked.promise;
            return fn();
          }, token);
        }
        return inner.run(fn, token);
      },
      cancel: (token, reason) => inner.cancel(token, reason),
    },
    count: () => writes,
    parkedAtHead,
    releaseParked,
  };
}

function fixture(sessionId: string): NormalizedSession {
  return baseSession({
    sessionId,
    cwd: "/sandbox/project",
    model: "claude-opus-4-5",
    startedAt: "2026-11-16T11:00:00.000Z",
    endedAt: "2026-11-16T11:05:00.000Z",
    fileModifiedAt: Date.parse("2026-11-16T11:00:00.000Z"),
    userMessages: 1,
    assistantMessages: 1,
    messages: [{ role: "assistant", timestamp: TIMESTAMP, text: "hello" }],
    tokensByModel: {
      "claude-opus-4-5": { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
    },
  });
}

function importerFor(
  h: OpenTestPrisma,
  queue: Pick<WriteQueue, "cancel">,
  log: (line: string) => void = () => undefined
): ReturnType<typeof createSqliteImporter> {
  return createSqliteImporter(h.prisma, createSqliteTokenUsageStore(h.prisma), {
    detectBillingMode: () => "metered_api",
    now: () => NOW,
    log,
    cancelInFlightWrite: (sessionId, reason) => queue.cancel(sessionId, reason),
  });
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
