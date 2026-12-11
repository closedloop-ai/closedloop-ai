import assert from "node:assert/strict";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import { createTranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import { redactedArchiveCursorTargetId } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  observeInput,
  T0,
  withStore,
} from "./helpers/transcript-sync-store-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

test("ISS-4710: listReady drains on the reader pool while a writer transaction is held busy", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput({ syncClass: "live" }));

    let releaseWrite!: () => void;
    const writeHeld = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let signalWriterHeld!: () => void;
    const writerHeld = new Promise<void>((resolve) => {
      signalWriterHeld = resolve;
    });
    let writeSettled = false;
    const busyWrite = prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.$queryRawUnsafe("SELECT 1");
        signalWriterHeld();
        try {
          await writeHeld;
          writeSettled = true;
        } finally {
          writeSettled = true;
        }
      })
    );
    busyWrite.catch(() => undefined);

    try {
      await writerHeld;

      const ready = await store.listReady(T0, 10, null);
      assert.equal(
        writeSettled,
        false,
        "listReady returned while the writer transaction was still held"
      );
      assert.equal(
        ready.length,
        1,
        "the queued row was discovered concurrently"
      );
      assert.equal(ready[0]?.externalSessionId, "sess-1");
    } finally {
      releaseWrite();
      await busyWrite;
    }
  } finally {
    await close();
  }
});

test("observe creates a queued row with the fingerprint fields", async () => {
  await withStore(async (store) => {
    const fp = await store.observe(observeInput());
    assert.equal(fp.status, "queued");
    assert.equal(fp.syncClass, "backfill");
    assert.equal(fp.lastSize, 500);
    assert.equal(fp.syncedByteOffset, 0);
    const persisted = await store.get("sess-1", "main");
    assert.equal(persisted?.status, "queued");
  });
});

test("recordUploaded advances the cursor and idles a caught-up file", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "idle");
    assert.equal(fp?.syncedByteOffset, 500);
    assert.equal(fp?.syncedSha256, "sha-500");
    assert.equal(fp?.syncedComputeTargetId, "ct-1");
  });
});

test("re-observing an unchanged, fully-synced file stays idle", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.observe(observeInput());
    assert.equal(fp.status, "idle");
  });
});

test("a fractional-mtime file re-observed identically stays idle (FEA-2834)", async () => {
  await withStore(async (store) => {
    const mtimeMs = 1_704_067_200_123.4;
    await store.observe(observeInput({ mtimeMs }));
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.observe(observeInput({ mtimeMs }));
    assert.equal(fp.status, "idle");
  });
});

test("a grown file re-queues on observe", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.observe(observeInput({ mtimeMs: 2000, size: 900 }));
    assert.equal(fp.status, "queued");
    assert.equal(fp.retryCount, 0);
  });
});

test("an unchanged file with an unsynced trailing tail stays idle (no flap)", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput({ size: 500 }));
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 480,
      syncedSha256: "sha-480",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.observe(observeInput({ size: 500 }));
    assert.equal(fp.status, "idle");
  });
});

test("ISS-4647: listMainBlobStates returns the page's main rows only, narrowed and clone-safe", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.observe(
      observeInput({ fileKey: "subagent:1", sourcePath: "/p/sub.jsonl" })
    );
    await store.observe(
      observeInput({ externalSessionId: "sess-2", sourcePath: "/p/s2.jsonl" })
    );
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha",
      storedEtag: "etag",
      syncedComputeTargetId: redactedArchiveCursorTargetId("target-1"),
      caughtUp: true,
      now: T0,
    });

    const states = await store.listMainBlobStates(["sess-1"]);

    assert.deepEqual(states, [
      {
        externalSessionId: "sess-1",
        status: "idle",
        syncedByteOffset: 500,
        syncedComputeTargetId: redactedArchiveCursorTargetId("target-1"),
        cloudUploadedAt: null,
        cloudUploadedComputeTargetId: null,
        terminalSkipReason: null,
      },
    ]);
    assert.deepEqual(await store.listMainBlobStates([]), []);
  });
});

test("growth observed while uploading is not lost after the upload settles", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput({ size: 500 }));
    await store.markUploading("sess-1", "main", T0, "ct-1");
    await store.observe(observeInput({ mtimeMs: 2000, size: 900 }));
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    const fp = await store.observe(observeInput({ mtimeMs: 2000, size: 900 }));
    assert.equal(fp.status, "queued");
  });
});

test("a compute-target switch re-queues a caught-up file", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });
    let fp = await store.observe(
      observeInput({ currentComputeTargetId: "ct-1" })
    );
    assert.equal(fp.status, "queued");

    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500-redacted",
      storedEtag: "etag-2",
      syncedComputeTargetId: redactedArchiveCursorTargetId("ct-1"),
      caughtUp: true,
      now: T0,
    });
    fp = await store.observe(observeInput({ currentComputeTargetId: "ct-1" }));
    assert.equal(fp.status, "idle");

    fp = await store.observe(observeInput({ currentComputeTargetId: "ct-2" }));
    assert.equal(fp.status, "queued");
  });
});

test("a redacted-domain cursor marker does not look like a compute-target switch", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha-500",
      storedEtag: "etag-1",
      syncedComputeTargetId: redactedArchiveCursorTargetId("ct-1"),
      caughtUp: true,
      now: T0,
    });

    const fp = await store.observe(
      observeInput({ currentComputeTargetId: "ct-1" })
    );

    assert.equal(fp.status, "idle");
    assert.equal(
      fp.syncedComputeTargetId,
      redactedArchiveCursorTargetId("ct-1")
    );
  });
});

test("recordFailure schedules a retry; dead marks the row dead", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 1,
      missingSourceCount: 2,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: "2026-07-09T00:05:00.000Z",
      lastError: "boom",
      laneStalledSince: null,
      now: T0,
    });
    let fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "failed");
    assert.equal(fp?.retryCount, 1);
    assert.equal(fp?.missingSourceCount, 2);
    assert.equal(fp?.lastError, "boom");

    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 5,
      missingSourceCount: 0,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.RetriesExhausted,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: null,
      lastError: "still boom",
      laneStalledSince: null,
      now: T0,
    });
    fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "dead");
  });
});

test("a dead file stays dead until it changes, then revives", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 5,
      missingSourceCount: 3,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.RetriesExhausted,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: null,
      lastError: "dead",
      laneStalledSince: null,
      now: T0,
    });
    let fp = await store.observe(observeInput());
    assert.equal(fp.status, "dead");
    fp = await store.observe(observeInput({ mtimeMs: 9999, size: 800 }));
    assert.equal(fp.status, "queued");
    assert.equal(fp.retryCount, 0);
    assert.equal(fp.missingSourceCount, 0);
  });
});

test("listReady drains live before backfill and skips future retries", async () => {
  await withStore(async (store) => {
    await store.observe(
      observeInput({
        externalSessionId: "b",
        fileKey: "main",
        syncClass: "backfill",
      })
    );
    await store.observe(
      observeInput({
        externalSessionId: "a",
        fileKey: "main",
        syncClass: "live",
      })
    );
    await store.observe(
      observeInput({
        externalSessionId: "c",
        fileKey: "main",
        syncClass: "live",
      })
    );
    await store.recordFailure({
      externalSessionId: "c",
      fileKey: "main",
      retryCount: 1,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: "2026-07-09T01:00:00.000Z",
      lastError: "later",
      laneStalledSince: null,
      now: T0,
    });

    const ready = await store.listReady("2026-07-09T00:10:00.000Z", 10, null);
    const ids = ready.map((r) => r.externalSessionId);
    assert.deepEqual(ids, ["a", "b"]);
  });
});

test("listReady pincer-interleaves oldest backfill so the tail never starves", async () => {
  await withStore(async (store) => {
    for (let i = 0; i < 5; i++) {
      await store.observe(
        observeInput({
          externalSessionId: `f${i}`,
          fileKey: "main",
          syncClass: "backfill",
          mtimeMs: 1000 + i,
        })
      );
    }

    const ready = await store.listReady("2026-07-09T00:10:00.000Z", 10, null);
    const ids = ready.map((r) => r.externalSessionId);
    assert.deepEqual(ids, ["f4", "f0", "f3", "f1", "f2"]);
    assert.equal(ids[1], "f0");
  });
});

test("listReady keeps live ahead of the backfill pincer", async () => {
  await withStore(async (store) => {
    await store.observe(
      observeInput({
        externalSessionId: "old",
        syncClass: "backfill",
        mtimeMs: 1,
      })
    );
    await store.observe(
      observeInput({
        externalSessionId: "new",
        syncClass: "backfill",
        mtimeMs: 9,
      })
    );
    await store.observe(
      observeInput({ externalSessionId: "live", syncClass: "live", mtimeMs: 5 })
    );

    const ready = await store.listReady("2026-07-09T00:10:00.000Z", 10, null);
    assert.deepEqual(
      ready.map((r) => r.externalSessionId),
      ["live", "new", "old"]
    );
  });
});

test("listRecent caps the read and returns newest files first (FEA-3385)", async () => {
  await withStore(async (store) => {
    for (let i = 0; i < 5; i++) {
      await store.observe(
        observeInput({
          externalSessionId: `f${i}`,
          fileKey: "main",
          syncClass: "backfill",
          mtimeMs: 1000 + i,
        })
      );
    }

    const capped = await store.listRecent(2);
    assert.deepEqual(
      capped.map((r) => r.externalSessionId),
      ["f4", "f3"]
    );

    const all = await store.listRecent(100);
    assert.deepEqual(
      all.map((r) => r.externalSessionId),
      ["f4", "f3", "f2", "f1", "f0"]
    );
  });
});

test("ISS-5348: statusCounts censuses the WHOLE table, not a recent window", async () => {
  await withStore(async (store) => {
    for (let i = 0; i < 3; i++) {
      await store.observe(
        observeInput({
          externalSessionId: `queued-${i}`,
          fileKey: "main",
          mtimeMs: 5000 + i,
        })
      );
    }
    await store.observe(
      observeInput({
        externalSessionId: "ancient",
        fileKey: "main",
        mtimeMs: 1,
      })
    );
    await store.markDead({
      externalSessionId: "ancient",
      fileKey: "main",
      reason: "too big",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });

    const counts = await store.statusCounts();

    assert.equal(counts.dead, 1, "an old dead row must still be counted");
    assert.equal(counts.queued, 3);
    assert.equal(counts.uploading, 0);
    assert.equal(counts.failed, 0);
    const window = await store.listRecent(2);
    assert.equal(
      window.some((row) => row.status === "dead"),
      false,
      "the old sampled read genuinely could not see this row"
    );
  });
});

test("ISS-5348: statusCounts starts every known status at zero", async () => {
  await withStore(async (store) => {
    assert.deepEqual(await store.statusCounts(), {
      idle: 0,
      queued: 0,
      uploading: 0,
      failed: 0,
      dead: 0,
    });
  });
});

test("ISS-5348: statusCounts drops an unknown status rather than throwing", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO transcript_sync_state (
           external_session_id, file_key, source_harness, source_path,
           source_path_hash, status, sync_class, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        "sess-rogue",
        "main",
        "claude",
        "/home/.claude/projects/p/sess-rogue.jsonl",
        "hash-rogue",
        "teleporting",
        "backfill",
        T0,
        T0
      )
    );

    const counts = await store.statusCounts();

    assert.deepEqual(counts, {
      idle: 0,
      queued: 0,
      uploading: 0,
      failed: 0,
      dead: 0,
    });
  } finally {
    await close();
  }
});

test("markDead terminally skips a file with a retained reason", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markDead({
      externalSessionId: "sess-1",
      fileKey: "main",
      reason: "skipped: too large",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });
    const fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "dead");
    assert.equal(fp?.lastError, "skipped: too large");
    assert.equal(fp?.nextAttemptAt, null);
    const ready = await store.listReady("2026-07-09T00:10:00.000Z", 10, null);
    assert.equal(ready.length, 0);
  });
});

test("markIdle settles a row with no actionable work", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markIdle("sess-1", "main", T0);
    const fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "idle");
  });
});

test("ISS-4716: listRecent reads on the reader pool while a writer transaction is held busy", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput({ syncClass: "live" }));

    let releaseWrite!: () => void;
    const writeHeld = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let signalWriterHeld!: () => void;
    const writerHeld = new Promise<void>((resolve) => {
      signalWriterHeld = resolve;
    });
    let writeSettled = false;
    const busyWrite = prisma.write((client) =>
      client.$transaction(async (tx) => {
        await tx.$queryRawUnsafe("SELECT 1");
        signalWriterHeld();
        try {
          await writeHeld;
          writeSettled = true;
        } finally {
          writeSettled = true;
        }
      })
    );
    busyWrite.catch(() => undefined);

    try {
      await writerHeld;

      const recent = await store.listRecent(100);
      assert.equal(
        writeSettled,
        false,
        "listRecent returned while the writer transaction was still held"
      );
      assert.equal(recent.length, 1, "the row was read concurrently");
      assert.equal(recent[0]?.externalSessionId, "sess-1");
    } finally {
      releaseWrite();
      await busyWrite;
    }
  } finally {
    await close();
  }
});

test("ISS-7096: observe never queues a foreign-owned session's transcript, and NULL-owner still queues", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    const mine = {
      userId: "019c2a66-37e4-7221-9c3b-e159549f4c93",
      organizationId: "0190f6a1-5b2c-7d3e-8f40-6a7b8c9d0e1f",
    };
    const other = {
      userId: "019e227c-52fb-75e5-bcad-b62cf2685dc6",
      organizationId: "019bec6e-27c2-7320-8be0-40e514918765",
    };
    await prisma.write((client) =>
      client.session.create({
        data: {
          id: "sess-foreign",
          name: "sess-foreign",
          status: "inactive",
          startedAt: T0,
          updatedAt: T0,
          userId: other.userId,
          organizationId: other.organizationId,
        },
      })
    );

    const foreignFp = await store.observe(
      observeInput({
        externalSessionId: "sess-foreign",
        signedInIdentity: mine,
      })
    );
    assert.equal(foreignFp.status, "idle");
    const regrown = await store.observe(
      observeInput({
        externalSessionId: "sess-foreign",
        signedInIdentity: mine,
        size: 4096,
        mtimeMs: Date.parse(T0) + 60_000,
      })
    );
    assert.equal(regrown.status, "idle");

    const unclaimedFp = await store.observe(
      observeInput({ signedInIdentity: mine })
    );
    assert.equal(unclaimedFp.status, "queued");

    const ownedFp = await store.observe(
      observeInput({
        externalSessionId: "sess-foreign",
        signedInIdentity: other,
        size: 8192,
        mtimeMs: Date.parse(T0) + 120_000,
      })
    );
    assert.equal(ownedFp.status, "queued");
  } finally {
    await close();
  }
});

test("cr-81036: observe withdraws an already-queued foreign-owned row instead of leaving it to drain", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    const mine = {
      userId: "019c2a66-37e4-7221-9c3b-e159549f4c93",
      organizationId: "0190f6a1-5b2c-7d3e-8f40-6a7b8c9d0e1f",
    };
    const other = {
      userId: "019e227c-52fb-75e5-bcad-b62cf2685dc6",
      organizationId: "019bec6e-27c2-7320-8be0-40e514918765",
    };
    await prisma.write((client) =>
      client.session.create({
        data: {
          id: "sess-switched",
          name: "sess-switched",
          status: "inactive",
          startedAt: T0,
          updatedAt: T0,
          userId: other.userId,
          organizationId: other.organizationId,
        },
      })
    );

    const queued = await store.observe(
      observeInput({ externalSessionId: "sess-switched" })
    );
    assert.equal(queued.status, "queued");

    const withdrawn = await store.observe(
      observeInput({
        externalSessionId: "sess-switched",
        signedInIdentity: mine,
      })
    );
    assert.equal(withdrawn.status, "idle");
    assert.equal(withdrawn.laneStalledSince, null);
    const ready = await store.listReady(T0, 10, null);
    assert.equal(
      ready.some((row) => row.externalSessionId === "sess-switched"),
      false
    );

    await prisma.write((client) =>
      client.transcriptSyncState.updateMany({
        where: { externalSessionId: "sess-switched" },
        data: { status: "uploading" },
      })
    );
    const midFlight = await store.observe(
      observeInput({
        externalSessionId: "sess-switched",
        signedInIdentity: mine,
      })
    );
    assert.equal(midFlight.status, "uploading");
  } finally {
    await close();
  }
});

test("ISS-9884: a dead-lettering failure persists its terminal skip reason", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.EnvironmentUnavailable,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: null,
      lastError: "bucket unavailable",
      laneStalledSince: null,
      now: T0,
    });

    const [state] = await store.listMainBlobStates(["sess-1"]);
    assert.equal(state?.status, "dead");
    assert.equal(
      state?.terminalSkipReason,
      TranscriptSkipReason.EnvironmentUnavailable
    );
  });
});

test("ISS-9884: a RETRYABLE failure persists no terminal reason", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 1,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: "2026-07-09T00:05:00.000Z",
      lastError: "boom",
      laneStalledSince: null,
      now: T0,
    });

    const [state] = await store.listMainBlobStates(["sess-1"]);
    assert.equal(state?.status, "failed");
    assert.equal(state?.terminalSkipReason, null);
  });
});

test("ISS-9884: markDead persists the reason, and a later upload clears it", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markDead({
      externalSessionId: "sess-1",
      fileKey: "main",
      reason: "oversized: 999 bytes",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });

    let [state] = await store.listMainBlobStates(["sess-1"]);
    assert.equal(state?.terminalSkipReason, TranscriptSkipReason.TooLarge);

    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha",
      storedEtag: "etag",
      syncedComputeTargetId: "ct-1",
      caughtUp: true,
      now: T0,
    });

    [state] = await store.listMainBlobStates(["sess-1"]);
    assert.equal(state?.status, "idle");
    assert.equal(state?.terminalSkipReason, null);
  });
});
