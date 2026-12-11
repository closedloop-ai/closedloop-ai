import assert from "node:assert/strict";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import { createTranscriptSyncStore } from "../src/main/database/transcript-sync-store.js";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
  TRANSCRIPT_UPLOAD_LEASE_MS,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  observeInput,
  T0,
  withStore,
} from "./helpers/transcript-sync-store-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

function afterT0(deltaMs: number): string {
  return new Date(Date.parse(T0) + deltaMs).toISOString();
}

test("ISS-7097: an EXPIRED upload lease is reclaimed to queued", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");
    assert.equal((await store.get("sess-1", "main"))?.status, "uploading");
    const reclaimed = await store.requeueExpiredUploadLeases({
      now: afterT0(TRANSCRIPT_UPLOAD_LEASE_MS + 1),
      leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
      claimableFrom: T0,
    });
    assert.equal(reclaimed, 1);
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");
  });
});

test("ISS-7097: a FRESH upload lease is NOT reclaimed", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");
    const reclaimed = await store.requeueExpiredUploadLeases({
      now: afterT0(TRANSCRIPT_UPLOAD_LEASE_MS - 1),
      leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
      claimableFrom: T0,
    });
    assert.equal(reclaimed, 0);
    assert.equal((await store.get("sess-1", "main"))?.status, "uploading");
  });
});

test("ISS-7097: a claim from a PREVIOUS process is reclaimed without waiting out the lease", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");
    const reclaimed = await store.requeueExpiredUploadLeases({
      now: afterT0(300_000),
      leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
      claimableFrom: afterT0(120_000),
    });
    assert.equal(reclaimed, 1);
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");
  });
});

test("ISS-7097: a pre-migration uploading row (null lease) is reclaimed", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");
    await prisma.write((client) =>
      client.transcriptSyncState.updateMany({
        where: { externalSessionId: "sess-1", fileKey: "main" },
        data: { uploadingSince: null },
      })
    );

    const reclaimed = await store.requeueExpiredUploadLeases({
      now: T0,
      leaseMs: TRANSCRIPT_UPLOAD_LEASE_MS,
      claimableFrom: T0,
    });
    assert.equal(reclaimed, 1);
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");
  } finally {
    await close();
  }
});

test("ISS-7097: a terminal failure settle clears the lane-stall run", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.RetriesExhausted,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: null,
      lastError: "complete returned HTTP 503",
      laneStalledSince: "2026-07-08T00:00:00.000Z",
      now: T0,
    });
    const row = await store.get("sess-1", "main");
    assert.equal(row?.status, "dead");
    assert.equal(row?.laneStalledSince, null);
  });
});

test("ISS-7097: a non-terminal lane-wide failure PERSISTS the stall run", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: afterT0(300_000),
      lastError: "complete returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });
    const row = await store.get("sess-1", "main");
    assert.equal(row?.status, "failed");
    assert.equal(row?.laneStalledSince, T0);
    assert.equal(row?.retryCount, 0, "the budget is held, not spent");
  });
});

test("ISS-7097: settling a row releases its upload lease", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    const readLease = async () =>
      (
        await prisma.client.transcriptSyncState.findUnique({
          where: {
            externalSessionId_fileKey: {
              externalSessionId: "sess-1",
              fileKey: "main",
            },
          },
        })
      )?.uploadingSince;

    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");
    assert.equal(await readLease(), T0);

    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 1,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: afterT0(30_000),
      lastError: "boom",
      laneStalledSince: null,
      now: T0,
    });
    assert.equal(await readLease(), null);
  } finally {
    await close();
  }
});

test("requeueStrandedMissingBlobs re-arms an idle row that never uploaded a byte (ISS-4621)", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markIdle("sess-1", "main", T0);
    const before = await store.get("sess-1", "main");
    assert.equal(before?.status, "idle");
    assert.equal(before?.syncedByteOffset, 0);

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-1",
      }),
      1
    );

    const after = await store.get("sess-1", "main");
    assert.equal(after?.status, "queued");
    assert.equal(after?.retryCount, 0);
    assert.equal(after?.missingSourceCount, 0);
    assert.equal(after?.nextAttemptAt, null);
  });
});

test("requeueStrandedMissingBlobs leaves a fully-synced idle row untouched (ISS-4621)", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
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
    const synced = await store.get("sess-1", "main");
    assert.equal(synced?.status, "idle");
    assert.ok((synced?.syncedByteOffset ?? 0) > 0);

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-1",
      }),
      0
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");
  });
});

test("ISS-4647: requeueStrandedMissingBlobs re-arms an idle row whose bytes belong to a PREVIOUS compute target", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha",
      storedEtag: "etag",
      syncedComputeTargetId: redactedArchiveCursorTargetId("target-old"),
      caughtUp: true,
      now: T0,
    });
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-new",
      }),
      1
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");
  });
});

test("ISS-4647: an offline recovery narrows back to never-uploaded rows only", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordUploaded({
      externalSessionId: "sess-1",
      fileKey: "main",
      syncedByteOffset: 500,
      syncedSha256: "sha",
      storedEtag: "etag",
      syncedComputeTargetId: redactedArchiveCursorTargetId("target-old"),
      caughtUp: true,
      now: T0,
    });

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: null,
      }),
      0
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");
  });
});

test("ISS-4815: a cloud-acknowledged zero-offset row stays settled across relaunches", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markCloudUploaded("sess-1", "main", T0, "target-1");
    const settled = await store.get("sess-1", "main");
    assert.equal(settled?.status, "idle");
    assert.equal(settled?.syncedByteOffset, 0);

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: "2026-07-09T01:00:00.000Z",
        computeTargetId: "target-1",
      }),
      0
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: "2026-07-09T02:00:00.000Z",
        computeTargetId: "target-1",
      }),
      0
    );
    const after = await store.get("sess-1", "main");
    assert.equal(after?.status, "idle");
    assert.equal(after?.missingSourceCount, 0);
  });
});

test("ISS-4815: the cloud acknowledgement clears the retry count and last error", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 3,
      missingSourceCount: 3,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: T0,
      lastError: "local transcript source missing",
      laneStalledSince: null,
      now: T0,
    });
    assert.equal((await store.get("sess-1", "main"))?.retryCount, 3);

    await store.markCloudUploaded("sess-1", "main", T0, "target-1");

    const row = await store.get("sess-1", "main");
    assert.equal(row?.status, "idle");
    assert.equal(row?.retryCount, 0);
    assert.equal(row?.lastError, null);
  });
});

test("ISS-4815: a genuinely stranded row is still re-armed alongside a cloud-acknowledged one", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput({ externalSessionId: "sess-ack" }));
    await store.markCloudUploaded("sess-ack", "main", T0, "target-1");
    await store.observe(observeInput({ externalSessionId: "sess-stranded" }));
    await store.markIdle("sess-stranded", "main", T0);

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-1",
      }),
      1
    );
    assert.equal((await store.get("sess-ack", "main"))?.status, "idle");
    assert.equal((await store.get("sess-stranded", "main"))?.status, "queued");
  });
});

test("ISS-4815: a pre-migration row (no cloud_uploaded_at value) is recovered exactly as before", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO transcript_sync_state (
           external_session_id, file_key, source_harness, source_path,
           source_path_hash, status, sync_class, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        "sess-legacy",
        "main",
        "claude",
        "/home/.claude/projects/p/sess-legacy.jsonl",
        "hash-legacy",
        "idle",
        "backfill",
        T0,
        T0
      )
    );

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-1",
      }),
      1
    );
    assert.equal((await store.get("sess-legacy", "main"))?.status, "queued");
  } finally {
    await close();
  }
});

test("ISS-4815: a changed file clears the persisted acknowledgement", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const store = createTranscriptSyncStore(prisma);
    await store.observe(observeInput());
    await store.markCloudUploaded("sess-1", "main", T0, "target-1");
    const acknowledged = await prisma.client.transcriptSyncState.findUnique({
      where: {
        externalSessionId_fileKey: {
          externalSessionId: "sess-1",
          fileKey: "main",
        },
      },
    });
    assert.equal(acknowledged?.cloudUploadedAt, T0);

    await store.observe(observeInput({ mtimeMs: 2000, size: 900 }));
    const rearmed = await prisma.client.transcriptSyncState.findUnique({
      where: {
        externalSessionId_fileKey: {
          externalSessionId: "sess-1",
          fileKey: "main",
        },
      },
    });
    assert.equal(rearmed?.status, "queued");
    assert.equal(rearmed?.cloudUploadedAt, null);
  } finally {
    await close();
  }
});

test("requeueRevoked settles a revoked mid-upload row back to queued (ISS-4621)", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markUploading("sess-1", "main", T0, "ct-1");

    assert.equal(await store.requeueRevoked("sess-1", "main", T0), 1);

    const after = await store.get("sess-1", "main");
    assert.equal(after?.status, "queued");
    assert.equal(after?.retryCount, 0);
    assert.equal(after?.missingSourceCount, 0);
    assert.equal(after?.nextAttemptAt, null);
  });
});

test("requeueRevoked is a 0-count no-op for an unknown identity (ISS-4621)", async () => {
  await withStore(async (store) => {
    assert.equal(await store.requeueRevoked("sess-none", "main", T0), 0);
  });
});

test("FEA-3489: reviveForForcedSync flips a dead row to queued and resets its counters", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 5,
      missingSourceCount: 2,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.RetriesExhausted,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: null,
      lastError: `${TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX}: 9 bytes exceeds cap`,
      laneStalledSince: null,
      now: T0,
    });
    assert.equal((await store.get("sess-1", "main"))?.status, "dead");

    const revived = await store.reviveForForcedSync({
      externalSessionId: "sess-1",
      fileKey: "main",
      now: "2026-07-09T01:00:00.000Z",
    });
    assert.equal(revived, 1);
    const fp = await store.get("sess-1", "main");
    assert.equal(fp?.status, "queued");
    assert.equal(fp?.retryCount, 0);
    assert.equal(fp?.missingSourceCount, 0);
    assert.equal(fp?.nextAttemptAt, null);
    assert.equal(fp?.lastError, null);
  });
});

test("FEA-3489: reviveForForcedSync is a no-op for a queued row and for an unknown id (returns 0)", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");

    const revived = await store.reviveForForcedSync({
      externalSessionId: "sess-1",
      fileKey: "main",
      now: "2026-07-09T02:00:00.000Z",
    });
    assert.equal(revived, 0);

    const other = await store.reviveForForcedSync({
      externalSessionId: "sess-OTHER",
      fileKey: "main",
      now: "2026-07-09T02:00:00.000Z",
    });
    assert.equal(other, 0);
  });
});

test("FEA-3489: reviveForForcedSync leaves a source_gone dead row dead", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 3,
      missingSourceCount: 3,
      dead: true,
      terminalSkipReason: TranscriptSkipReason.RetriesExhausted,
      terminalSkipComputeTargetId: null,
      lastError: `${TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX} after 3 attempt(s)`,
      laneStalledSince: null,
      nextAttemptAt: null,
      now: T0,
    });
    assert.equal((await store.get("sess-1", "main"))?.status, "dead");

    const revived = await store.reviveForForcedSync({
      externalSessionId: "sess-1",
      fileKey: "main",
      now: "2026-07-09T03:00:00.000Z",
    });
    assert.equal(revived, 0);
    assert.equal((await store.get("sess-1", "main"))?.status, "dead");
  });
});

test("redriveDeadLettered flips only the target harness's dead rows to queued (FEA-3932)", async () => {
  await withStore(async (store) => {
    await store.observe(
      observeInput({
        externalSessionId: "opencode-1",
        sourceHarness: "opencode",
        sourcePath:
          "/state/transcript-materialized/opencode/opencode-1/main.jsonl",
      })
    );
    await store.markDead({
      externalSessionId: "opencode-1",
      fileKey: "main",
      reason: "skipped: source gone",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });
    await store.observe(
      observeInput({ externalSessionId: "claude-1", sourceHarness: "claude" })
    );
    await store.markDead({
      externalSessionId: "claude-1",
      fileKey: "main",
      reason: "skipped: too large",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });

    const redriven = await store.redriveDeadLettered({
      sourceHarness: "opencode",
      now: "2026-07-09T00:10:00.000Z",
    });
    assert.equal(redriven, 1);

    const opencode = await store.get("opencode-1", "main");
    assert.equal(opencode?.status, "queued");
    assert.equal(opencode?.lastError, null);
    assert.equal(opencode?.retryCount, 0);
    assert.equal(opencode?.missingSourceCount, 0);
    assert.equal(opencode?.nextAttemptAt, null);

    const claude = await store.get("claude-1", "main");
    assert.equal(claude?.status, "dead");
    assert.equal(claude?.lastError, "skipped: too large");
  });
});

test("redriveDeadLettered with lastErrorPrefix revives only the source-gone family, not too_large (FEA-3932)", async () => {
  await withStore(async (store) => {
    await store.observe(
      observeInput({
        externalSessionId: "opencode-gone",
        sourceHarness: "opencode",
      })
    );
    await store.markDead({
      externalSessionId: "opencode-gone",
      fileKey: "main",
      reason: `${TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX} after 3 attempt(s)`,
      terminalSkipReason: TranscriptSkipReason.SourceGone,
      terminalSkipComputeTargetId: null,
      now: T0,
    });
    await store.observe(
      observeInput({
        externalSessionId: "opencode-huge",
        sourceHarness: "opencode",
      })
    );
    await store.markDead({
      externalSessionId: "opencode-huge",
      fileKey: "main",
      reason: "skipped: 9999 bytes exceeds 2048-byte cap",
      terminalSkipReason: TranscriptSkipReason.TooLarge,
      terminalSkipComputeTargetId: null,
      now: T0,
    });

    const redriven = await store.redriveDeadLettered({
      sourceHarness: "opencode",
      lastErrorPrefix: TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
      now: "2026-07-09T00:10:00.000Z",
    });
    assert.equal(redriven, 1);

    const gone = await store.get("opencode-gone", "main");
    assert.equal(gone?.status, "queued");
    const huge = await store.get("opencode-huge", "main");
    assert.equal(huge?.status, "dead");
    assert.equal(huge?.lastError, "skipped: 9999 bytes exceeds 2048-byte cap");
  });
});

test("redriveDeadLettered ignores non-dead opencode rows (FEA-3932)", async () => {
  await withStore(async (store) => {
    await store.observe(
      observeInput({
        externalSessionId: "opencode-2",
        sourceHarness: "opencode",
      })
    );
    const redriven = await store.redriveDeadLettered({
      sourceHarness: "opencode",
      now: "2026-07-09T00:10:00.000Z",
    });
    assert.equal(redriven, 0);
    const fp = await store.get("opencode-2", "main");
    assert.equal(fp?.status, "queued");
  });
});

test("ISS-4815: a cloud acknowledgement from a PREVIOUS compute target re-arms after a switch", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markCloudUploaded("sess-1", "main", T0, "target-old");
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-old",
      }),
      0
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: "2026-07-09T01:00:00.000Z",
        computeTargetId: "target-new",
      }),
      1
    );
    const after = await store.get("sess-1", "main");
    assert.equal(after?.status, "queued");
    assert.equal(after?.retryCount, 0);
    assert.equal(after?.missingSourceCount, 0);
  });
});

test("ISS-4815: an offline recovery leaves a cloud-acknowledged row settled", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markCloudUploaded("sess-1", "main", T0, "target-old");

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: null,
      }),
      0
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "idle");
  });
});

test("ISS-4815: an UNATTRIBUTABLE acknowledgement stays eligible for recovery", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.markCloudUploaded("sess-1", "main", T0, null);

    assert.equal(
      await store.requeueStrandedMissingBlobs({
        now: T0,
        computeTargetId: "target-1",
      }),
      1
    );
    assert.equal((await store.get("sess-1", "main"))?.status, "queued");
  });
});
