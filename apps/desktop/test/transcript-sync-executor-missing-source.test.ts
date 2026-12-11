import assert from "node:assert/strict";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX,
  TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS,
  TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS,
  TranscriptSourceHarness,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  fakeFsDeps,
  fingerprint,
  NOW,
  recordingClient,
  recordingStore,
} from "./helpers/transcript-sync-executor-fixtures.js";

test("FEA-3555: a never-uploaded missing source under threshold backs off (not terminal)", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({ retryCount: 0, missingSourceCount: 0 })
  );
  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
  assert.equal(store.dead.length, 0);
  assert.equal(store.idled.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].retryCount, 1);
  assert.equal(store.failures[0].missingSourceCount, 1);
  assert.equal(store.failures[0].dead, false);
  assert.ok(store.failures[0].nextAttemptAt !== null);
});

test("FEA-3555: a never-uploaded missing source at threshold is terminally skipped as source_gone", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );
  assert.deepEqual(result, {
    kind: "skipped",
    reason: "source gone",
    permanent: true,
    permanentCause: TranscriptSkipReason.SourceGone,
  });
  assert.equal(store.failures.length, 0);
  assert.equal(store.idled.length, 0);
  assert.equal(store.dead.length, 1);
  assert.equal(store.dead[0].id, "sess-1");
  assert.equal(store.dead[0].key, "main");
  assert.ok(store.dead[0].reason.includes("source gone"));
  assert.equal(
    store.dead[0].terminalSkipReason,
    TranscriptSkipReason.TooLarge,
    "the local column carries the server's answer, so it cannot contradict what the cloud serves"
  );
  assert.equal(client.skipRequests.length, 1);
  assert.deepEqual(client.skipRequests[0], {
    computeTargetId: "ct-1",
    externalSessionId: "sess-1",
    fileKey: "main",
    sourceHarness: "claude",
    reason: "source_gone",
  });
});

test("ISS-4815: a missing source the cloud already holds settles through the DURABLE cloud-uploaded terminal", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    return Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: TranscriptSkipReason.SourceGone,
      sessionDetailId: null,
    });
  };
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );

  assert.equal(client.skipRequests.length, 1);
  assert.deepEqual(store.cloudUploaded, ["sess-1:main"]);
  assert.deepEqual(store.cloudUploadedTargets, ["ct-1"]);
  assert.deepEqual(store.idled, []);
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 0);
  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
});

test("ISS-4621: a consent revocation after claim suppresses the skip POST (nothing leaves the lane)", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  let calls = 0;
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    isSyncStillPermitted: () => {
      calls += 1;
      return calls < 2;
    },
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );

  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
  assert.equal(client.skipRequests.length, 0, "no POST after revocation");
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].dead, false);
});

test("ISS-4621: source_gone at threshold stays retryable when the cloud skip is NOT acknowledged", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  client.skip = () => Promise.reject(new Error("relay 502"));
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );
  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].dead, false);
  assert.equal(
    store.failures[0].missingSourceCount,
    TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS
  );
  assert.ok(store.failures[0].nextAttemptAt !== null);
});

test("ISS-4647: an unacknowledged source_gone skip is redriven from the PERSISTED row until the cloud acks", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  let ackFails = true;
  client.skip = (request: unknown) => {
    client.skipRequests.push(request);
    if (ackFails) {
      return Promise.reject(new Error("relay 502"));
    }
    return Promise.resolve({
      status: "skipped" as const,
      permanentFailureReason: TranscriptSkipReason.SourceGone,
      sessionDetailId: null,
    });
  };
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  const first = await executor.syncFile(
    fingerprint({
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );
  assert.deepEqual(first, { kind: "skipped", reason: "file missing" });
  assert.equal(store.dead.length, 0, "not dead while the skip is unacked");

  const persisted = fingerprint({
    status: "failed",
    retryCount: store.failures[0].retryCount,
    missingSourceCount: store.failures[0].missingSourceCount,
    nextAttemptAt: store.failures[0].nextAttemptAt,
    lastError: store.failures[0].lastError,
  });
  ackFails = false;
  const second = await executor.syncFile(persisted);

  assert.deepEqual(second, {
    kind: "skipped",
    reason: "source gone",
    permanent: true,
    permanentCause: TranscriptSkipReason.SourceGone,
  });
  assert.equal(client.skipRequests.length, 2, "the skip POST was re-attempted");
  assert.equal(store.dead.length, 1, "dead-lettered only after the cloud ack");
  assert.ok(
    store.dead[0].reason.startsWith(TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX)
  );
});

test("ISS-4647: a batch-materialized (opencode) missing source below its longer bound backs off instead of idling", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      externalSessionId: "opencode-1",
      sourceHarness: "opencode",
      syncedByteOffset: 0,
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS,
      retryCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS,
    })
  );
  assert.deepEqual(result, {
    kind: "skipped",
    reason: "materialized source not ready",
  });
  assert.deepEqual(
    store.idled,
    [],
    "never settles to the absorbing idle state"
  );
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].dead, false);
  assert.equal(
    store.failures[0].missingSourceCount,
    TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS + 1
  );
  assert.ok(store.failures[0].nextAttemptAt !== null);
  assert.equal(client.skipRequests.length, 0);
});

test("ISS-4695 item 3: a batch-materialized (opencode) missing source AT its longer bound emits materialized_source_unavailable, NOT source_gone", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      externalSessionId: "opencode-1",
      sourceHarness: "opencode",
      syncedByteOffset: 0,
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS - 1,
    })
  );
  assert.deepEqual(result, {
    kind: "skipped",
    reason: "materialized source unavailable",
    permanent: true,
    permanentCause: TranscriptSkipReason.MaterializedSourceUnavailable,
  });
  assert.equal(store.dead.length, 1);
  assert.equal(store.dead[0].id, "opencode-1");
  assert.equal(store.dead[0].key, "main");
  assert.ok(
    store.dead[0].reason.startsWith(TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX)
  );
  assert.equal(store.idled.length, 0);
  assert.equal(store.failures.length, 0);
  assert.equal(client.skipRequests.length, 1);
  assert.deepEqual(client.skipRequests[0], {
    computeTargetId: "ct-1",
    externalSessionId: "opencode-1",
    fileKey: "main",
    sourceHarness: "opencode",
    reason: TranscriptSkipReason.MaterializedSourceUnavailable,
  });
});

test("ISS-4695 item 3: a raw Claude/Codex (non-materialized) missing source at threshold still emits source_gone", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      sourceHarness: TranscriptSourceHarness.Codex,
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );
  assert.deepEqual(result, {
    kind: "skipped",
    reason: "source gone",
    permanent: true,
    permanentCause: TranscriptSkipReason.SourceGone,
  });
  assert.equal(store.dead.length, 1);
  assert.equal(client.skipRequests.length, 1);
  assert.deepEqual(client.skipRequests[0], {
    computeTargetId: "ct-1",
    externalSessionId: "sess-1",
    fileKey: "main",
    sourceHarness: TranscriptSourceHarness.Codex,
    reason: TranscriptSkipReason.SourceGone,
  });
});

test("ISS-4647: a batch-materialized (opencode) source that never materializes terminates at its bound", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      externalSessionId: "opencode-1",
      sourceHarness: "opencode",
      syncedByteOffset: 0,
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS - 1,
    })
  );

  assert.deepEqual(result, {
    kind: "skipped",
    reason: "materialized source unavailable",
    permanent: true,
    permanentCause: TranscriptSkipReason.MaterializedSourceUnavailable,
  });
  assert.equal(store.dead.length, 1);
  assert.ok(
    store.dead[0].reason.startsWith(TRANSCRIPT_SOURCE_GONE_DEAD_LETTER_PREFIX),
    "carries the prefix the FEA-3932 OpenCode redrive matches, so a fixed materializer still heals it"
  );
  assert.equal(client.skipRequests.length, 1);
});

test("ISS-4647: the recovery-to-skip sequence terminates a re-armed opencode row", async () => {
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
    ...fakeFsDeps(null),
  });

  let row = fingerprint({
    externalSessionId: "opencode-1",
    sourceHarness: "opencode",
    syncedByteOffset: 0,
  });
  let attempts = 0;
  let last = await executor.syncFile(row);
  while (!(last.kind === "skipped" && last.permanent === true)) {
    attempts += 1;
    assert.ok(
      attempts <= TRANSCRIPT_SYNC_MAX_MATERIALIZED_SOURCE_ATTEMPTS,
      "the ladder must converge within its bound"
    );
    const persisted = store.failures.at(-1);
    assert.ok(persisted, "each non-terminal attempt persists a retryable row");
    row = fingerprint({
      ...row,
      status: "failed",
      retryCount: persisted.retryCount,
      missingSourceCount: persisted.missingSourceCount,
    });
    last = await executor.syncFile(row);
  }

  assert.equal(store.dead.length, 1);
  assert.deepEqual(store.idled, []);
  assert.equal(client.skipRequests.length, 1);
});

test("FEA-3555: transient-failure retryCount does NOT trip the source_gone threshold (isolated counter)", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      retryCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS + 2,
      missingSourceCount: 0,
    })
  );
  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
  assert.equal(store.dead.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(store.failures.length, 1);
  assert.equal(
    store.failures[0].retryCount,
    TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS + 3
  );
  assert.equal(store.failures[0].missingSourceCount, 1);
});

test("FEA-3555: a missing source with bytes already uploaded idles (cloud has content)", async () => {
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
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      syncedByteOffset: 500,
      syncedComputeTargetId: redactedArchiveCursorTargetId("ct-1"),
      retryCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS,
    })
  );
  assert.deepEqual(result, { kind: "skipped", reason: "file missing" });
  assert.deepEqual(store.idled, ["sess-1:main"]);
  assert.equal(store.dead.length, 0);
  assert.equal(store.failures.length, 0);
  assert.equal(client.skipRequests.length, 0);
});

test("ISS-4647: a missing source whose bytes belong to a PREVIOUS target terminates instead of idling", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-new",
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  const result = await executor.syncFile(
    fingerprint({
      syncedByteOffset: 500,
      syncedComputeTargetId: redactedArchiveCursorTargetId("ct-old"),
      missingSourceCount: TRANSCRIPT_SYNC_MAX_MISSING_SOURCE_ATTEMPTS - 1,
    })
  );

  assert.deepEqual(result, {
    kind: "skipped",
    reason: "source gone",
    permanent: true,
    permanentCause: TranscriptSkipReason.SourceGone,
  });
  assert.deepEqual(store.idled, []);
  assert.equal(store.dead.length, 1);
  assert.equal(client.skipRequests.length, 1);
});
