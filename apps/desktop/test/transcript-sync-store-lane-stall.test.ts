import assert from "node:assert/strict";
import { test } from "vitest";
import {
  redactedArchiveCursorTargetId,
  TRANSCRIPT_LANE_STALL_CEILING_MS,
  TRANSCRIPT_LANE_STALL_RETRY_MS,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  observeInput,
  T0,
  withStore,
} from "./helpers/transcript-sync-store-fixtures.js";

test("ISS-8689: a changed file during a TRANSIENT lane stall still resets the backoff", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 3,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: "2026-07-09T00:05:00.000Z",
      lastError: "/desktop/transcripts/sync-plan returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });

    const fp = await store.observe(observeInput({ mtimeMs: 9999, size: 800 }));

    assert.equal(fp.status, "queued", "a changed file re-queues");
    assert.equal(
      fp.nextAttemptAt,
      null,
      "an UNCLASSIFIED lane stall must not hold a changed file back — the cloud may have recovered"
    );
    assert.equal(fp.retryCount, 0, "the ladder resets with it");
    assert.equal(
      fp.laneStalledSince,
      T0,
      "the stall clock itself survives the re-queue, so the 24h ceiling keeps its origin"
    );
  });
});

test("ISS-8689: an observation never restarts the lane-stall clock, changed or not", async () => {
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
      nextAttemptAt: "2026-07-09T00:05:00.000Z",
      lastError: "/desktop/transcripts/sync-plan returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });

    const swept = await store.observe(
      observeInput({ now: "2026-07-09T00:31:00.000Z" })
    );
    assert.equal(
      swept.laneStalledSince,
      T0,
      "re-observing an unchanged file is not an event in the stall run"
    );
    assert.equal(
      swept.nextAttemptAt,
      "2026-07-09T00:05:00.000Z",
      "nor may it move the pending attempt"
    );

    const revivedAt = new Date(
      Date.parse(T0) + TRANSCRIPT_LANE_STALL_CEILING_MS + 1000
    ).toISOString();
    const revived = await store.observe(
      observeInput({ mtimeMs: 9999, size: 800, now: revivedAt })
    );
    assert.equal(revived.status, "queued", "a changed file still re-queues");
    assert.equal(
      revived.laneStalledSince,
      T0,
      "a spent clock is still the run's origin — only a settle ends a run"
    );
  });
});

test("ISS-8689: a changed file may not shorten an open CONFIGURATION stand-down", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    const standDownUntil = "2026-07-09T01:00:00.000Z";
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: standDownUntil,
      lastError: "/desktop/transcripts/sync-plan returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });

    const fp = await store.observe(
      observeInput({
        mtimeMs: 9999,
        size: 800,
        now: "2026-07-09T00:05:00.000Z",
      })
    );

    assert.equal(
      fp.status,
      "queued",
      "the row still re-queues — nothing is lost"
    );
    assert.equal(
      fp.nextAttemptAt,
      standDownUntil,
      "the hour the server asked for survives the file change; the new bytes go out on the next attempt"
    );
    assert.equal(
      fp.laneStalledSince,
      T0,
      "and the run keeps its origin, so the 24h ceiling still terminates it"
    );
  });
});

test("ISS-8689: a changed file still clears a stand-down within the lane-stall floor", async () => {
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
      nextAttemptAt: new Date(
        Date.parse(T0) + TRANSCRIPT_LANE_STALL_RETRY_MS
      ).toISOString(),
      lastError: "/desktop/transcripts/sync-plan returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });

    const fp = await store.observe(observeInput({ mtimeMs: 9999, size: 800 }));

    assert.equal(
      fp.nextAttemptAt,
      null,
      "a first-rung wait is not a stand-down to protect — the cloud may already be back"
    );
  });
});

test("ISS-8689: a Retry-After stand-down is not cut short in its final rung", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput());
    const standDownUntil = "2026-07-09T01:00:00.000Z";
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: standDownUntil,
      lastError: "/desktop/transcripts/sync-plan returned HTTP 503",
      laneStalledSince: T0,
      now: T0,
    });

    const fp = await store.observe(
      observeInput({
        mtimeMs: 9999,
        size: 800,
        now: "2026-07-09T00:55:00.000Z",
      })
    );

    assert.equal(fp.status, "queued", "the row still re-queues");
    assert.equal(
      fp.nextAttemptAt,
      standDownUntil,
      "the last five minutes of a server minimum are still the server minimum"
    );
  });
});

test("ISS-8689: a compute-target rewrite clears the previous target's stand-down", async () => {
  await withStore(async (store) => {
    await store.observe(observeInput({ currentComputeTargetId: "ct-1" }));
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
    await store.recordFailure({
      externalSessionId: "sess-1",
      fileKey: "main",
      retryCount: 0,
      missingSourceCount: 0,
      dead: false,
      terminalSkipReason: null,
      terminalSkipComputeTargetId: null,
      nextAttemptAt: "2026-07-09T01:00:00.000Z",
      lastError: "/desktop/transcripts/sync-plan returned HTTP 401",
      laneStalledSince: T0,
      now: T0,
    });

    const fp = await store.observe(
      observeInput({
        currentComputeTargetId: "ct-2",
        now: "2026-07-09T00:05:00.000Z",
      })
    );

    assert.equal(fp.status, "queued", "a target switch re-queues the row");
    assert.equal(
      fp.nextAttemptAt,
      null,
      "the new target does not inherit the old target's stand-down"
    );
    assert.equal(
      fp.laneStalledSince,
      T0,
      "the run still keeps its origin — a rewrite is not a settle"
    );
  });
});
