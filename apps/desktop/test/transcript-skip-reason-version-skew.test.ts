import assert from "node:assert/strict";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import {
  type DesktopTranscriptsClient,
  TranscriptSyncClientError,
} from "../src/main/transcript/desktop-transcripts-client.js";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import { TranscriptSourceHarness } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  fakeFsDeps,
  fingerprint,
  NOW,
  recordingStore,
} from "./helpers/transcript-sync-executor-fixtures.js";

const COMPUTE_TARGET = "ct-1";

type SkipAttempt = { sourceHarness: string; reason: TranscriptSkipReason };

function skewedClient(
  rejectReasons: readonly string[],
  error: () => Error
): {
  client: DesktopTranscriptsClient;
  attempts: SkipAttempt[];
} {
  const attempts: SkipAttempt[] = [];
  const client = buildClient(attempts, rejectReasons, error);
  return { client, attempts };
}

function buildClient(
  attempts: SkipAttempt[],
  rejectReasons: readonly string[],
  error: () => Error
): DesktopTranscriptsClient {
  const client = {
    syncPlan: () =>
      Promise.resolve({
        mode: "noop" as const,
        syncedByteOffset: 0,
        storedEtag: null,
      }),
    uploadPut: () => Promise.resolve(),
    uploadPart: () => Promise.resolve(),
    complete: () =>
      Promise.resolve({
        status: TranscriptUploadStatus.Uploaded,
        syncedByteOffset: 0,
        storedEtag: null,
        sessionDetailId: null,
      }),
    skip: (request: SkipAttempt) => {
      attempts.push({
        sourceHarness: request.sourceHarness,
        reason: request.reason,
      });
      if (rejectReasons.includes(request.reason)) {
        return Promise.reject(error());
      }
      return Promise.resolve({
        status: TranscriptUploadStatus.Skipped,
        permanentFailureReason: request.reason,
        sessionDetailId: null,
      });
    },
  };
  return client;
}

function makeExecutor(client: DesktopTranscriptsClient) {
  return createTranscriptSyncExecutor({
    store: recordingStore(),
    client,
    getComputeTargetId: () => COMPUTE_TARGET,
    now: () => NOW,
    ...fakeFsDeps(null),
  });
}

const OPENCODE_FP = fingerprint({
  sourceHarness: TranscriptSourceHarness.OpenCode,
});

test("ISS-4820: a 400 rejecting the recoverable reason falls back to source_gone and SETTLES", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.MaterializedSourceUnavailable],
    () => new TranscriptSyncClientError("/skip returned HTTP 400", 400)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    OPENCODE_FP,
    TranscriptSkipReason.MaterializedSourceUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(
    result,
    {
      acked: true,
      status: TranscriptUploadStatus.Skipped,
      reason: TranscriptSkipReason.SourceGone,
    },
    "the row reaches an ACKNOWLEDGED terminal state instead of looping forever"
  );
  assert.deepEqual(
    attempts.map((attempt) => attempt.reason),
    [
      TranscriptSkipReason.MaterializedSourceUnavailable,
      TranscriptSkipReason.SourceGone,
    ],
    "the new reason is tried first, then exactly ONE fallback to the old hard reason"
  );
});

test("ISS-4820: the fallback is ONE-SHOT — a server rejecting BOTH reasons does not loop", async () => {
  const { client, attempts } = skewedClient(
    [
      TranscriptSkipReason.MaterializedSourceUnavailable,
      TranscriptSkipReason.SourceGone,
    ],
    () => new TranscriptSyncClientError("/skip returned HTTP 400", 400)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    OPENCODE_FP,
    TranscriptSkipReason.MaterializedSourceUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(
    result,
    { acked: false },
    "an unacknowledged skip stays on the retry ladder (the pre-existing contract)"
  );
  assert.equal(
    attempts.length,
    2,
    "exactly two POSTs: the fallback reason is hard, so it cannot re-trigger the fallback"
  );
});

test("ISS-4820: a TRANSIENT failure is still just retried — no premature hard terminal", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.MaterializedSourceUnavailable],
    () => new TranscriptSyncClientError("/skip returned HTTP 503", 503)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    OPENCODE_FP,
    TranscriptSkipReason.MaterializedSourceUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, { acked: false });
  assert.deepEqual(
    attempts.map((attempt) => attempt.reason),
    [TranscriptSkipReason.MaterializedSourceUnavailable],
    "an outage must NOT be converted into source_gone — the source may still be there"
  );
});

test("ISS-4820: a non-status transport error is retried, never downgraded", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.MaterializedSourceUnavailable],
    () => new TranscriptSyncClientError("access token unavailable")
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    OPENCODE_FP,
    TranscriptSkipReason.MaterializedSourceUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, { acked: false });
  assert.equal(attempts.length, 1, "no fallback without an explicit 400");
});

test("ISS-4820: a 400 on a HARD reason does NOT trigger a fallback (nothing to downgrade to)", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.TooLarge],
    () => new TranscriptSyncClientError("/skip returned HTTP 400", 400)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.TooLarge,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, { acked: false });
  assert.deepEqual(
    attempts.map((attempt) => attempt.reason),
    [TranscriptSkipReason.TooLarge],
    "only a RECOVERABLE reason has a hard fallback; a hard one is already terminal"
  );
});

test("ISS-9884: a 400 on environment_unavailable falls back to retries_exhausted, NOT source_gone", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.EnvironmentUnavailable],
    () => new TranscriptSyncClientError("/skip returned HTTP 400", 400)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.EnvironmentUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(
    attempts.map((attempt) => attempt.reason),
    [
      TranscriptSkipReason.EnvironmentUnavailable,
      TranscriptSkipReason.RetriesExhausted,
    ],
    "the old server is told the label it already understands for this case"
  );
  assert.deepEqual(result, {
    acked: true,
    status: TranscriptUploadStatus.Skipped,
    reason: TranscriptSkipReason.RetriesExhausted,
  });
});

test("ISS-9884: that fallback is one-shot — retries_exhausted is hard, so it cannot re-trigger", async () => {
  const { client, attempts } = skewedClient(
    [
      TranscriptSkipReason.EnvironmentUnavailable,
      TranscriptSkipReason.RetriesExhausted,
    ],
    () => new TranscriptSyncClientError("/skip returned HTTP 400", 400)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.EnvironmentUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, { acked: false });
  assert.equal(attempts.length, 2);
});

function echoingClient(
  persisted: TranscriptSkipReason | null
): DesktopTranscriptsClient {
  const { client } = skewedClient([], () => new Error("unused"));
  return {
    ...client,
    skip: () =>
      Promise.resolve({
        status: TranscriptUploadStatus.Skipped,
        permanentFailureReason: persisted,
        sessionDetailId: null,
      }),
  };
}

test("ISS-9884: the reason the server PERSISTED wins over the one requested", async () => {
  const result = await makeExecutor(
    echoingClient(TranscriptSkipReason.TooLarge)
  ).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.EnvironmentUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, {
    acked: true,
    status: TranscriptUploadStatus.Skipped,
    reason: TranscriptSkipReason.TooLarge,
  });
});

test("ISS-9884: a terminal this build cannot name persists null, not the request", async () => {
  const result = await makeExecutor(echoingClient(null)).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.EnvironmentUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, {
    acked: true,
    status: TranscriptUploadStatus.Skipped,
    reason: null,
  });
});

test("ISS-9884: a 503 on environment_unavailable is retried, never downgraded", async () => {
  const { client, attempts } = skewedClient(
    [TranscriptSkipReason.EnvironmentUnavailable],
    () => new TranscriptSyncClientError("/skip returned HTTP 503", 503)
  );

  const result = await makeExecutor(client).notifyPermanentSkip(
    fingerprint(),
    TranscriptSkipReason.EnvironmentUnavailable,
    COMPUTE_TARGET
  );

  assert.deepEqual(result, { acked: false });
  assert.deepEqual(
    attempts.map((attempt) => attempt.reason),
    [TranscriptSkipReason.EnvironmentUnavailable]
  );
});
