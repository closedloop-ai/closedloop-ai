import assert from "node:assert/strict";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { describe, it } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  createTranscriptSyncStore,
  type TranscriptObserveInput,
  type TranscriptSyncStore,
} from "../src/main/database/transcript-sync-store.js";
import { TranscriptDrainQueue } from "../src/main/transcript-sync/transcript-drain-queue.js";
import type {
  TranscriptSyncExecutor,
  TranscriptSyncResult,
} from "../src/main/transcript-sync/transcript-sync-executor.js";
import { TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX } from "../src/main/transcript-sync/transcript-sync-types.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-07-09T00:00:00.000Z";
const TARGET = "ct-1";

function observeInput(externalSessionId: string): TranscriptObserveInput {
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
  };
}

function executorReturning(
  outcome: () => Promise<TranscriptSyncResult>
): TranscriptSyncExecutor & { calls: number } {
  const executor = {
    calls: 0,
    syncFile: () => {
      executor.calls += 1;
      return outcome();
    },
    notifyPermanentSkip: () =>
      Promise.resolve({
        acked: true as const,
        status: TranscriptUploadStatus.Skipped,
        reason: TranscriptSkipReason.RetriesExhausted,
      }),
  };
  return executor;
}

function makeQueue(
  store: TranscriptSyncStore | null,
  executor: TranscriptSyncExecutor,
  logs: string[],
  getComputeTargetId: () => string | null = () => TARGET
): TranscriptDrainQueue {
  return new TranscriptDrainQueue({
    shouldRun: () => true,
    resolveRuntime: () => (store ? { store, executor } : null),
    getComputeTargetId,
    now: () => NOW,
    log: (message) => logs.push(message),
    concurrency: 2,
  });
}

async function withStore(
  run: (store: TranscriptSyncStore, prisma: DesktopPrisma) => Promise<void>
): Promise<void> {
  const { prisma, close } = await openTestPrisma();
  try {
    await run(createTranscriptSyncStore(prisma), prisma);
  } finally {
    await close();
  }
}

async function markDead(
  prisma: DesktopPrisma,
  externalSessionId: string,
  lastError: string | null
): Promise<void> {
  await prisma.write((client) =>
    client.transcriptSyncState.update({
      where: {
        externalSessionId_fileKey: { externalSessionId, fileKey: "main" },
      },
      data: { status: TranscriptSyncStatus.Dead, lastError },
    })
  );
}

describe("no runtime", () => {
  it("drainOnce and forceSyncOversized do nothing before the db-host is ready", async () => {
    let targetReads = 0;
    const executor = executorReturning(() => Promise.resolve({ kind: "noop" }));
    const queue = makeQueue(null, executor, [], () => {
      targetReads += 1;
      return TARGET;
    });
    await queue.drainOnce();
    assert.deepEqual(await queue.forceSyncOversized("sess-a", "main"), {
      kind: "unavailable",
    });
    assert.equal(targetReads, 0);
    assert.equal(executor.calls, 0);
  });
});

describe("drainOnce", () => {
  it("logs a partial upload that leaves more to sync", async () => {
    await withStore(async (store) => {
      await store.observe(observeInput("sess-a"));
      const logs: string[] = [];
      const executor = executorReturning(() =>
        Promise.resolve({ kind: "uploaded", caughtUp: false })
      );
      await makeQueue(store, executor, logs).drainOnce();
      assert.equal(executor.calls, 1);
      assert.ok(logs.includes("transcript main advanced; more to sync"));
    });
  });

  it("does not log progress for a caught-up upload", async () => {
    await withStore(async (store) => {
      await store.observe(observeInput("sess-a"));
      const logs: string[] = [];
      const executor = executorReturning(() =>
        Promise.resolve({ kind: "uploaded", caughtUp: true })
      );
      await makeQueue(store, executor, logs).drainOnce();
      assert.equal(executor.calls, 1);
      assert.equal(
        logs.includes("transcript main advanced; more to sync"),
        false
      );
    });
  });
});

describe("forceSyncOversized", () => {
  it("reports a dead row with no recorded error as permanent with the default reason", async () => {
    await withStore(async (store, prisma) => {
      await store.observe(observeInput("sess-a"));
      await markDead(prisma, "sess-a", null);
      const executor = executorReturning(() =>
        Promise.resolve({ kind: "noop" })
      );
      assert.deepEqual(
        await makeQueue(store, executor, []).forceSyncOversized(
          "sess-a",
          "main"
        ),
        { kind: "permanent", reason: "transcript permanently unavailable" }
      );
      assert.equal(executor.calls, 0);
    });
  });

  it("returns noop when the revived row's first window answers noop", async () => {
    await withStore(async (store, prisma) => {
      await store.observe(observeInput("sess-a"));
      await markDead(
        prisma,
        "sess-a",
        `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX} too big`
      );
      const executor = executorReturning(() =>
        Promise.resolve({ kind: "noop" })
      );
      assert.deepEqual(
        await makeQueue(store, executor, []).forceSyncOversized(
          "sess-a",
          "main"
        ),
        { kind: "noop" }
      );
      assert.equal(executor.calls, 1);
    });
  });

  it("stringifies a non-Error throw into the failure reason", async () => {
    await withStore(async (store, prisma) => {
      await store.observe(observeInput("sess-a"));
      await markDead(
        prisma,
        "sess-a",
        `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX} too big`
      );
      const executor = executorReturning(() => Promise.reject("raw failure"));
      const result = await makeQueue(store, executor, []).forceSyncOversized(
        "sess-a",
        "main"
      );
      assert.deepEqual(result, { kind: "failed", reason: "raw failure" });
      assert.equal(
        (await store.get("sess-a", "main"))?.lastError,
        "raw failure"
      );
    });
  });
});
