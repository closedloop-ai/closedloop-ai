import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_FILE_BYTES,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  fakeUploadWindow,
  fingerprint,
  NOW,
  recordingClient,
  recordingStore,
} from "./helpers/transcript-sync-executor-fixtures.js";

test("an oversize file is dead-lettered before any read or upload", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const oversize = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: oversize, mtimeMs: 1000 }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(store.uploadingMarks.length, 1);
  assert.equal(store.dead.length, 1);
  assert.equal(store.dead[0].id, "sess-1");
  assert.equal(store.dead[0].key, "main");
  assert.ok(store.dead[0].reason.includes("exceeds"));
  assert.equal(
    store.dead[0].terminalSkipComputeTargetId,
    "ct-1",
    "scoped to the target whose cloud acknowledged the skip"
  );
  assert.equal(client.planRequests.length, 0);
  assert.equal(client.puts.length, 0);
  assert.equal(client.parts.length, 0);
  assert.equal(store.idled.length, 0);
  assert.equal(client.skipRequests.length, 1);
  assert.deepEqual(client.skipRequests[0], {
    computeTargetId: "ct-1",
    externalSessionId: "sess-1",
    fileKey: "main",
    sourceHarness: "claude",
    reason: "too_large",
  });
});

test("ISS-4621: an oversize file stays retryable when the cloud skip is NOT acknowledged", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = () => Promise.reject(new Error("relay 502"));
  const oversize = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: oversize, mtimeMs: 1000 }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].dead, false);
  assert.equal(store.failures[0].missingSourceCount, 0);
  assert.ok(store.failures[0].nextAttemptAt !== null);
});

test("ISS-4695: an oversize file the cloud already holds (status uploaded) settles readable, NOT dead", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      sessionDetailId: null,
    });
  };
  const oversize = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: oversize, mtimeMs: 1000 }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  const result = await executor.syncFile(fingerprint());

  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(client.skipRequests.length, 1);
  assert.equal(store.dead.length, 0);
  assert.deepEqual(store.cloudUploaded, ["sess-1:main"]);
  assert.deepEqual(store.idled, []);
  assert.equal(store.failures.length, 0);
  assert.equal((result as { permanent?: boolean }).permanent, undefined);
});

test("ISS-4695: an oversize file the cloud recorded as skipped IS dead-lettered (regression pin)", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Skipped,
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      sessionDetailId: null,
    });
  };
  const oversize = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: oversize, mtimeMs: 1000 }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(client.skipRequests.length, 1);
  assert.equal(store.dead.length, 1);
  assert.equal(store.idled.length, 0);
  assert.equal(store.failures.length, 0);
});

test("ISS-4695: an unknown skip status (version-skewed server) leaves the row retryable, never dead", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Pending,
      permanentFailureReason: TranscriptSkipReason.TooLarge,
      sessionDetailId: null,
    });
  };
  const oversize = TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: oversize, mtimeMs: 1000 }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(client.skipRequests.length, 1);
  assert.equal(store.dead.length, 0);
  assert.equal(store.idled.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].dead, false);
  assert.ok(store.failures[0].nextAttemptAt !== null);
});

test("FEA-3489: bypassSizeCap uploads an oversize file instead of dead-lettering it", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "https://s3/put-oversize",
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    500
  );
  const oversizeBytes = Buffer.alloc(500, 1);
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () =>
      Promise.resolve({
        size: TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1,
        mtimeMs: 1000,
      }),
    prepareUploadWindow: () => Promise.resolve(fakeUploadWindow(oversizeBytes)),
  });

  const result = await executor.syncFile(fingerprint(), {
    bypassSizeCap: true,
  });

  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.equal(store.dead.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(client.puts.length, 1);
  assert.equal(client.completeRequests.length, 1);
});

test("FEA-3489: without bypassSizeCap an oversize file still dead-letters (default is enforced)", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () =>
      Promise.resolve({
        size: TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1,
        mtimeMs: 1000,
      }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window without bypass");
    },
  });

  const result = await executor.syncFile(fingerprint(), {
    bypassSizeCap: false,
  });
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(store.dead.length, 1);
  assert.equal(client.skipRequests.length, 1);
});

test("FEA-3489: an oversize RESUME IN PROGRESS (syncedByteOffset > 0) is finished by the automatic drain, not re-dead-lettered", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "https://s3/put-resume",
      planEndOffset: 500,
      syncedByteOffset: 200,
      storedEtag: "etag-resume",
    },
    500
  );
  const bytes = Buffer.alloc(500, 1);
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () =>
      Promise.resolve({
        size: TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1,
        mtimeMs: 1000,
      }),
    prepareUploadWindow: () => Promise.resolve(fakeUploadWindow(bytes)),
  });

  const result = await executor.syncFile(
    fingerprint({ syncedByteOffset: 200, syncedSha256: "prefix-sha" })
  );

  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.equal(store.dead.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(client.puts.length, 1);
  assert.equal(client.completeRequests.length, 1);
});

test("FEA-3489: the oversize dead-letter reason carries the shared cap prefix so the force-revive can match it", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () =>
      Promise.resolve({
        size: TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1,
        mtimeMs: 1000,
      }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare upload window for an oversize file");
    },
  });

  await executor.syncFile(fingerprint());
  assert.equal(store.dead.length, 1);
  assert.ok(
    store.dead[0].reason.startsWith(TRANSCRIPT_OVERSIZED_DEAD_LETTER_PREFIX)
  );
});

test("FEA-3583: a large main transcript (over the old 25 MiB cap) is synced, not dropped", async () => {
  const OLD_CAP = 25 * 1024 * 1024;
  const largeMainSize = OLD_CAP * 4;
  assert.ok(
    largeMainSize < TRANSCRIPT_SYNC_MAX_FILE_BYTES,
    "a realistic large main transcript must be under the pathological backstop"
  );
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "multipart",
      uploadId: "up-big",
      parts: [
        { partNumber: 1, offset: 0, byteLength: largeMainSize, url: "u1" },
      ],
      planEndOffset: largeMainSize,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    largeMainSize
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () => Promise.resolve({ size: largeMainSize, mtimeMs: 1000 }),
    prepareUploadWindow: (_path: string, rawEndOffset: number) =>
      Promise.resolve({
        planEndOffset: rawEndOffset,
        checksums: {
          sha256Hex: `sha-${rawEndOffset}`,
          crc64NvmeBase64: `crc-${rawEndOffset}`,
          byteLength: rawEndOffset,
        },
        openRangeStream: () => Readable.from([]),
        dispose: () => Promise.resolve(),
      }),
  });

  const result = await executor.syncFile(fingerprint());
  assert.equal(result.kind, "uploaded");
  assert.equal(store.dead.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(client.planRequests.length, 1);
  assert.equal(client.parts.length, 1);
  assert.equal(client.completeRequests.length, 1);
});

test("FEA-3583: a pathological runaway file above the backstop is still dead-lettered", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    statFile: () =>
      Promise.resolve({
        size: TRANSCRIPT_SYNC_MAX_FILE_BYTES + 1,
        mtimeMs: 1000,
      }),
    prepareUploadWindow: () => {
      throw new Error("must not prepare a pathological file");
    },
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "skipped", reason: "file too large" });
  assert.equal(store.dead.length, 1);
  assert.equal(client.planRequests.length, 0);
  assert.equal(client.skipRequests.length, 1);
});
