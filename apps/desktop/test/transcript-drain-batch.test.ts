import assert from "node:assert/strict";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import type { TranscriptSettle } from "../src/main/database/transcript-sync-settle.js";
import {
  createTranscriptSyncStore,
  type TranscriptObserveInput,
  type TranscriptSyncStore,
} from "../src/main/database/transcript-sync-store.js";
import { TranscriptDrainQueue } from "../src/main/transcript-sync/transcript-drain-queue.js";
import {
  type TranscriptSyncExecutor,
  type TranscriptSyncFileOptions,
  type TranscriptSyncResult,
  TranscriptSyncRevokedError,
} from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  TRANSCRIPT_UPLOAD_LEASE_MS,
  type TranscriptFingerprint,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import { deferred } from "./deferred.js";
import { makeRecordingQueue, openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-07-09T00:00:00.000Z";
const COMPUTE_TARGET = "ct-1";
const CRASH_BEFORE_FLUSH = /crash before flush/;
const REQUEUE_REVOKED_WRITE_FAILED = /requeueRevoked write failed/;

function observeInput(
  externalSessionId: string,
  overrides: Partial<TranscriptObserveInput> = {}
): TranscriptObserveInput {
  return {
    externalSessionId,
    fileKey: "main",
    sourceHarness: "claude",
    sourcePath: `/home/.claude/projects/p/${externalSessionId}.jsonl`,
    sourcePathHash: `hash-${externalSessionId}`,
    mtimeMs: 1000,
    size: 500,
    syncClass: "live",
    now: NOW,
    ...overrides,
  };
}

function batchingFakeExecutor(
  store: TranscriptSyncStore,
  makeSettle: (fp: TranscriptFingerprint) => TranscriptSettle,
  result: TranscriptSyncResult
): TranscriptSyncExecutor {
  return {
    async syncFile(
      fp: TranscriptFingerprint,
      options?: TranscriptSyncFileOptions
    ): Promise<TranscriptSyncResult> {
      await store.markUploading(fp.externalSessionId, fp.fileKey, NOW, "ct-1");
      const settle = makeSettle(fp);
      if (options?.settleCollector) {
        options.settleCollector(settle);
      } else {
        await applyImmediateSettle(store, settle);
      }
      return result;
    },
    notifyPermanentSkip: () =>
      Promise.resolve({
        acked: true as const,
        status: TranscriptUploadStatus.Skipped,
        reason: TranscriptSkipReason.RetriesExhausted,
      }),
  };
}

function applyImmediateSettle(
  store: TranscriptSyncStore,
  settle: TranscriptSettle
): Promise<void> {
  if (settle.kind === "uploaded") {
    return store.recordUploaded(settle);
  }
  if (settle.kind === "idle") {
    return store.markIdle(settle.externalSessionId, settle.fileKey, settle.now);
  }
  return Promise.resolve();
}

function makeDrainQueue(
  store: TranscriptSyncStore,
  executor: TranscriptSyncExecutor,
  concurrency: number
): TranscriptDrainQueue {
  return new TranscriptDrainQueue({
    shouldRun: () => true,
    resolveRuntime: () => ({ store, executor }),
    getComputeTargetId: () => COMPUTE_TARGET,
    now: () => NOW,
    log: () => undefined,
    concurrency,
  });
}

function uploadedSettle(fp: TranscriptFingerprint): TranscriptSettle {
  return {
    kind: "uploaded",
    externalSessionId: fp.externalSessionId,
    fileKey: fp.fileKey,
    syncedByteOffset: 500,
    syncedSha256: "sha-500",
    storedEtag: "etag-1",
    syncedComputeTargetId: COMPUTE_TARGET,
    caughtUp: true,
    now: NOW,
  };
}

test("ISS-4723: a drain batch coalesces every SETTLE into ONE write while markUploading stays per-file", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const store = createTranscriptSyncStore(prisma);
    const fileCount = 5;
    for (let i = 0; i < fileCount; i += 1) {
      await store.observe(observeInput(`sess-${i}`));
    }

    const executor = batchingFakeExecutor(store, uploadedSettle, {
      kind: "uploaded",
      caughtUp: true,
    });
    const drain = makeDrainQueue(store, executor, fileCount);

    const writesBeforeDrain = queue.runs;
    await drain.drainOnce();
    const drainWrites = queue.runs - writesBeforeDrain;

    assert.equal(
      drainWrites,
      fileCount + 1,
      "markUploading is per-file (fileCount writes) and all settles coalesce into one batch write"
    );

    for (let i = 0; i < fileCount; i += 1) {
      const fp = await store.get(`sess-${i}`, "main");
      assert.equal(fp?.status, "idle", `sess-${i} settled to idle`);
      assert.equal(fp?.syncedByteOffset, 500);
      assert.equal(fp?.syncedComputeTargetId, COMPUTE_TARGET);
    }
  } finally {
    await close();
  }
});

test("ISS-4723/ISS-4849 crash-safety: a settle lost before the batch flush never fakes `idle`, and is re-armed (in-process, then by the lease reclaim)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput("sess-crash"));

    const crashingStore: TranscriptSyncStore = {
      ...store,
      recordBatchSettled: () => Promise.reject(new Error("crash before flush")),
    };
    const executor = batchingFakeExecutor(crashingStore, uploadedSettle, {
      kind: "uploaded",
      caughtUp: true,
    });
    const drain = makeDrainQueue(crashingStore, executor, 4);

    await assert.rejects(
      () => drain.drainOnce(),
      CRASH_BEFORE_FLUSH,
      "the batch flush failure surfaces (models the crash)"
    );

    const afterFlushFailure = await store.get("sess-crash", "main");
    assert.notEqual(
      afterFlushFailure?.status,
      "idle",
      "the dropped settle never produces a false idle"
    );

    assert.equal(
      afterFlushFailure?.status,
      "queued",
      "ISS-4849: the drain re-queues the unsettled row in-process, not at next boot"
    );

    await store.markUploading("sess-crash", "main", NOW, "ct-1");
    const revived = await store.requeueExpiredUploadLeases({
      now: new Date(
        Date.parse(NOW) + TRANSCRIPT_UPLOAD_LEASE_MS + 1
      ).toISOString(),
      leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
      claimableFrom: NOW,
    });
    assert.equal(revived, 1);
    const recovered = await store.get("sess-crash", "main");
    assert.equal(
      recovered?.status,
      "queued",
      "the expired-lease reclaim still revives a stranded uploading row to queued"
    );
  } finally {
    await close();
  }
});

function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

test("ISS-4723: a sibling worker's terminal settle is NOT lost when another worker's own write rejects mid-batch", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput("sess-revoked"));
    await store.observe(observeInput("sess-slow"));

    const rejectingStore: TranscriptSyncStore = {
      ...store,
      requeueRevoked: () =>
        Promise.reject(new Error("requeueRevoked write failed")),
    };

    const executor: TranscriptSyncExecutor = {
      async syncFile(
        fp: TranscriptFingerprint,
        options?: TranscriptSyncFileOptions
      ): Promise<TranscriptSyncResult> {
        await store.markUploading(
          fp.externalSessionId,
          fp.fileKey,
          NOW,
          "ct-1"
        );
        if (fp.externalSessionId === "sess-revoked") {
          throw new TranscriptSyncRevokedError();
        }
        await nextTick();
        options?.settleCollector?.(uploadedSettle(fp));
        return { kind: "uploaded", caughtUp: true };
      },
      notifyPermanentSkip: () =>
        Promise.resolve({
          acked: true as const,
          status: TranscriptUploadStatus.Skipped,
          reason: TranscriptSkipReason.RetriesExhausted,
        }),
    };
    const drain = makeDrainQueue(rejectingStore, executor, 4);

    await assert.rejects(
      () => drain.drainOnce(),
      REQUEUE_REVOKED_WRITE_FAILED,
      "the failing worker's write rejection is propagated after the flush"
    );

    const sibling = await store.get("sess-slow", "main");
    assert.equal(
      sibling?.status,
      "idle",
      "the slower sibling settled to idle despite the peer worker's rejection"
    );
    assert.equal(sibling?.syncedByteOffset, 500);
  } finally {
    await close();
  }
});

test("ISS-4723: recordBatchSettled applies every terminal settle kind in one write and no-ops an empty batch", async () => {
  const queue = makeRecordingQueue();
  const { prisma, close } = await openTestPrisma(queue);
  try {
    const store = createTranscriptSyncStore(prisma);
    for (const id of ["up", "idle", "dead", "fail"]) {
      await store.observe(observeInput(id));
    }

    const before = queue.runs;
    await store.recordBatchSettled([]);
    assert.equal(queue.runs, before, "empty batch does no write");

    const settles: TranscriptSettle[] = [
      {
        kind: "uploaded",
        externalSessionId: "up",
        fileKey: "main",
        syncedByteOffset: 500,
        syncedSha256: "sha",
        storedEtag: "etag",
        syncedComputeTargetId: COMPUTE_TARGET,
        caughtUp: true,
        now: NOW,
      },
      { kind: "idle", externalSessionId: "idle", fileKey: "main", now: NOW },
      {
        kind: "dead",
        externalSessionId: "dead",
        fileKey: "main",
        reason: "skipped: terminal",
        terminalSkipReason: TranscriptSkipReason.TooLarge,
        terminalSkipComputeTargetId: null,
        now: NOW,
      },
      {
        kind: "failure",
        externalSessionId: "fail",
        fileKey: "main",
        retryCount: 2,
        missingSourceCount: 0,
        dead: false,
        terminalSkipReason: null,
        terminalSkipComputeTargetId: null,
        nextAttemptAt: "2026-07-09T00:05:00.000Z",
        lastError: "boom",
        laneStalledSince: null,
        now: NOW,
      },
    ];
    const writesBefore = queue.runs;
    await store.recordBatchSettled(settles);
    assert.equal(
      queue.runs - writesBefore,
      1,
      "the whole mixed-kind batch is ONE write"
    );

    const up = await store.get("up", "main");
    assert.equal(up?.status, "idle");
    assert.equal(up?.syncedByteOffset, 500);
    const idle = await store.get("idle", "main");
    assert.equal(idle?.status, "idle");
    const dead = await store.get("dead", "main");
    assert.equal(dead?.status, "dead");
    assert.equal(dead?.lastError, "skipped: terminal");
    const fail = await store.get("fail", "main");
    assert.equal(fail?.status, "failed");
    assert.equal(fail?.retryCount, 2);
    assert.equal(fail?.nextAttemptAt, "2026-07-09T00:05:00.000Z");
  } finally {
    await close();
  }
});

test("ISS-4815: a cloudUploaded settle persists its acknowledgement through the BATCH flush", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput("ack"));
    await store.recordFailure({
      externalSessionId: "ack",
      fileKey: "main",
      retryCount: 2,
      missingSourceCount: 2,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: NOW,
      lastError: "local transcript source missing",
      laneStalledSince: null,
      now: NOW,
    });

    await store.recordBatchSettled([
      {
        kind: "cloudUploaded",
        externalSessionId: "ack",
        fileKey: "main",
        now: NOW,
        computeTargetId: COMPUTE_TARGET,
      },
    ]);

    const row = await store.get("ack", "main");
    assert.equal(row?.status, "idle");
    assert.equal(row?.retryCount, 0);
    assert.equal(row?.lastError, null);
    const [blobState] = await store.listMainBlobStates(["ack"]);
    assert.equal(blobState?.cloudUploadedAt, NOW);
    assert.equal(blobState?.cloudUploadedComputeTargetId, COMPUTE_TARGET);
    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: NOW,
        computeTargetId: COMPUTE_TARGET,
      }),
      0
    );
  } finally {
    await close();
  }
});

test("ISS-4723: a settle for a vanished row is a no-op and does NOT abort later settles in the same batch", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput("after"));
    const settles: TranscriptSettle[] = [
      { kind: "idle", externalSessionId: "gone", fileKey: "main", now: NOW },
      {
        kind: "uploaded",
        externalSessionId: "after",
        fileKey: "main",
        syncedByteOffset: 500,
        syncedSha256: "sha",
        storedEtag: "etag",
        syncedComputeTargetId: COMPUTE_TARGET,
        caughtUp: true,
        now: NOW,
      },
    ];

    await store.recordBatchSettled(settles);

    const after = await store.get("after", "main");
    assert.equal(
      after?.status,
      "idle",
      "the settle after the vanished row still applied — no P2025 abort"
    );
    assert.equal(after?.syncedByteOffset, 500);
    const gone = await store.get("gone", "main");
    assert.equal(gone, null, "the vanished row stays absent (no-op)");
  } finally {
    await close();
  }
});

test("settles a completed transcript while another streams", async () => {
  const { prisma, close } = await openTestPrisma();
  const longStarted = deferred();
  const finishLong = deferred();
  const shortSettled = deferred();
  try {
    const backingStore = createTranscriptSyncStore(prisma);
    const store: TranscriptSyncStore = {
      ...backingStore,
      async recordBatchSettled(batch) {
        await backingStore.recordBatchSettled(batch);
        if (batch.some((settle) => settle.externalSessionId === "short")) {
          shortSettled.resolve();
        }
      },
    };
    await store.observe(observeInput("long"));
    await store.observe(observeInput("short"));
    const original = batchingFakeExecutor(store, uploadedSettle, {
      kind: "uploaded",
      caughtUp: true,
    });
    const executor: TranscriptSyncExecutor = {
      ...original,
      async syncFile(fp, options) {
        if (fp.externalSessionId === "long") {
          options?.onStreaming?.();
          longStarted.resolve();
          await finishLong.promise;
        } else {
          await longStarted.promise;
        }
        return original.syncFile(fp, options);
      },
    };

    const drain = makeDrainQueue(store, executor, 2).drainOnce();
    try {
      await Promise.race([
        shortSettled.promise,
        drain.then(() => {
          throw new Error("Drain finished before settling short transcript");
        }),
      ]);
      assert.equal((await store.get("short", "main"))?.syncedByteOffset, 500);
      assert.equal((await store.get("long", "main"))?.syncedByteOffset, 0);
    } finally {
      finishLong.resolve();
      await drain;
    }
    assert.equal((await store.get("long", "main"))?.syncedByteOffset, 500);
  } finally {
    await close();
  }
});
