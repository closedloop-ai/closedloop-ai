import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  TranscriptForbiddenCode,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { test } from "vitest";
import type { SyncLaneBatchEvent } from "../src/main/agent-sync/sync-lane-cloud-health.js";
import { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import {
  classifyS3PutFailure,
  S3PutFailureClass,
} from "../src/main/transcript-sync/transcript-s3-put-classification.js";
import {
  TRANSCRIPT_LANE_STALL_CEILING_MS,
  TRANSCRIPT_LANE_STALL_RETRY_MS,
  type TranscriptFingerprint,
} from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  fakeExecutor,
  fakeScheduler,
  fakeStore,
  fingerprint,
  makeService,
  NOW,
} from "./helpers/transcript-sync-fixtures.js";

function readyRow(
  overrides: Partial<TranscriptFingerprint> = {}
): TranscriptFingerprint {
  return fingerprint({
    externalSessionId: "sess-a",
    fileKey: "main",
    ...overrides,
  });
}

async function drainWith(
  error: unknown,
  row: TranscriptFingerprint = readyRow(),
  executorOverrides: {
    skipAck?: boolean;
    skipStatus?: TranscriptUploadStatus;
  } = {}
) {
  const store = fakeStore([row]);
  const { service } = makeService({
    store,
    scheduler: fakeScheduler().scheduler,
    executor: fakeExecutor({
      syncFile: () => Promise.reject(error),
      ...executorOverrides,
    }),
  });
  await service.drainOnce();
  return store;
}

async function drainCapturingBatchReason(
  error: unknown
): Promise<SyncReason[]> {
  const events: SyncLaneBatchEvent[] = [];
  const { service } = makeService({
    store: fakeStore([readyRow()]),
    scheduler: fakeScheduler().scheduler,
    executor: fakeExecutor({ syncFile: () => Promise.reject(error) }),
    emitSyncBatch: (event) => events.push(event),
  });
  await service.drainOnce();
  return events.map((event) => event.reason).filter((r) => r !== undefined);
}

test("ISS-7097: a 409 is row-attributable — it settles and advances the ladder", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError(
      "/desktop/transcripts/complete returned HTTP 409",
      409
    )
  );

  assert.equal(store.failures.length, 1);
  assert.equal(store.failures[0].retryCount, 1, "the ladder must advance");
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "ISS-14818 keeps the durable deadline across reachable and unavailable failures"
  );
});

test("ISS-7097: a 503 does NOT burn the per-row retry budget", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 503", 503)
  );

  assert.equal(store.failures.length, 1);
  assert.equal(
    store.failures[0].retryCount,
    0,
    "a cloud outage must not march a healthy row toward retries_exhausted"
  );
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "the stall run opens now, so the wall-clock ceiling has an origin"
  );
  assert.equal(store.failures[0].dead, false);
});

test("ISS-8689: a lane-wide 503 reschedules on the first lane-stall rung", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 503", 503)
  );

  assert.equal(
    store.failures[0].nextAttemptAt,
    new Date(Date.parse(NOW) + TRANSCRIPT_LANE_STALL_RETRY_MS).toISOString(),
    "a 503 with no Retry-After opens its stall run on the 5-minute floor"
  );
});

test("ISS-7097: a 429 is lane-wide too", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 429", 429)
  );

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-7097: a 401 is lane-wide — auth loss is not the row's fault", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 401", 401)
  );

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-7097: a BARE 403 keeps the per-row ladder", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 403", 403)
  );

  assert.equal(store.failures[0].retryCount, 1);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-7097: an ongoing stall keeps its original start instant", async () => {
  const started = "2026-07-08T23:00:00.000Z";
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 500", 500),
    readyRow({ laneStalledSince: started })
  );

  assert.equal(store.failures[0].laneStalledSince, started);
  assert.equal(store.failures[0].dead, false);
});

test("ISS-7097: a stall past the ceiling still reaches a terminal state", async () => {
  const started = new Date(
    Date.parse(NOW) - TRANSCRIPT_LANE_STALL_CEILING_MS - 1
  ).toISOString();
  const store = await drainWith(
    new TranscriptSyncClientError("complete returned HTTP 503", 503),
    readyRow({ laneStalledSince: started }),
    { skipAck: true, skipStatus: TranscriptUploadStatus.Skipped }
  );

  assert.equal(
    store.failures[0].dead,
    true,
    "freezing retryCount removes the attempt bound, so the clock has to supply one"
  );
  assert.equal(store.failures[0].laneStalledSince, started);
});

test("ISS-14818: a pre-window non-client throw preserves attempts and starts the deadline", async () => {
  const store = await drainWith(new Error("socket hang up"));

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-14818: a pre-window row crossing its deadline never gives up the whole lane", async () => {
  const started = new Date(
    Date.parse(NOW) - TRANSCRIPT_LANE_STALL_CEILING_MS - 1
  ).toISOString();
  const store = fakeStore([readyRow({ laneStalledSince: started })]);
  const stamps: (string | null)[] = [];
  store.recordLaneGiveUp = (_key, gaveUpAt) => {
    stamps.push(gaveUpAt);
    return Promise.resolve();
  };
  let fail = true;
  let uploads = 0;
  const { service } = makeService({
    store,
    scheduler: fakeScheduler().scheduler,
    executor: fakeExecutor({
      syncFile: () => {
        if (fail) {
          return Promise.reject(new Error("EACCES before upload window"));
        }
        uploads += 1;
        return Promise.resolve({ kind: "noop" as const });
      },
    }),
  });
  await service.drainOnce();
  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].dead, true);
  assert.deepEqual(stamps, []);
  fail = false;
  store.ready = [readyRow({ externalSessionId: "healthy-transcript" })];
  await service.drainOnce();
  assert.equal(uploads, 1);
  assert.deepEqual(stamps, []);
});

test("ISS-8599: a policy-denied 403 does NOT burn the per-row retry budget", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError(
      "/desktop/transcripts/sync-plan returned HTTP 403",
      403,
      undefined,
      TranscriptForbiddenCode.PolicyDisabled
    )
  );

  assert.equal(store.failures.length, 1);
  assert.equal(
    store.failures[0].retryCount,
    0,
    "an org policy the desktop cannot influence must not march the corpus toward retries_exhausted"
  );
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "the terminal path stays reachable on the wall clock instead"
  );
  assert.equal(store.failures[0].dead, false);
});

test("ISS-8599: an ownership 403 does NOT burn the per-row retry budget either", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError(
      "/desktop/transcripts/sync-plan returned HTTP 403",
      403,
      undefined,
      TranscriptForbiddenCode.NotOwned
    )
  );

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "the transcript twin of the session lane's target_not_owned, which FEA-3425 already defers without touching a counter"
  );
});

test("ISS-8599: a 403 whose code this build cannot name keeps the bare-403 ladder", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError(
      "/desktop/transcripts/sync-plan returned HTTP 403 (code: transcript_some_future_denial)",
      403,
      undefined,
      undefined
    )
  );

  assert.equal(store.failures[0].retryCount, 1);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8599: a policy-denied 403 is REPORTED as feature_disabled, not target_not_owned", async () => {
  const reasons = await drainCapturingBatchReason(
    new TranscriptSyncClientError(
      "/desktop/transcripts/sync-plan returned HTTP 403",
      403,
      undefined,
      TranscriptForbiddenCode.PolicyDisabled
    )
  );

  assert.deepEqual(reasons, [SyncReason.FeatureDisabled]);
});

test("ISS-8599: an ownership 403 is still reported as target_not_owned", async () => {
  const reasons = await drainCapturingBatchReason(
    new TranscriptSyncClientError(
      "/desktop/transcripts/sync-plan returned HTTP 403",
      403,
      undefined,
      TranscriptForbiddenCode.NotOwned
    )
  );

  assert.deepEqual(reasons, [SyncReason.TargetNotOwned]);
});

test("ISS-8599: a BARE 403 keeps the status-derived reason", async () => {
  const reasons = await drainCapturingBatchReason(
    new TranscriptSyncClientError("complete returned HTTP 403", 403)
  );

  assert.deepEqual(reasons, [SyncReason.TargetNotOwned]);
});

function s3PutError(
  status: number,
  errorCode?: string
): TranscriptSyncClientError {
  return new TranscriptSyncClientError(
    `transcript fullPut returned HTTP ${status}`,
    status,
    undefined,
    undefined,
    { errorCode }
  );
}

test("ISS-8608: an expired presign does NOT burn the per-row retry budget", async () => {
  const store = await drainWith(s3PutError(403, "ExpiredToken"));

  assert.equal(store.failures.length, 1);
  assert.equal(
    store.failures[0].retryCount,
    0,
    "a URL that expired while a slow upload ran is a condition of the URL, not of these bytes"
  );
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "and the terminal path stays reachable on the wall clock instead"
  );
  assert.equal(store.failures[0].dead, false);
});

test("ISS-8608: a mid-part socket stall does NOT burn the per-row retry budget", async () => {
  const store = await drainWith(s3PutError(400, "IncompleteBody"));

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8608: an unreadable S3 body inherits the environmental default", async () => {
  const store = await drainWith(s3PutError(400, undefined));

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8608: a code this build has never seen inherits the environmental default", async () => {
  const store = await drainWith(s3PutError(400, "SomeFutureS3Code"));

  assert.equal(store.failures[0].retryCount, 0);
});

test("ISS-8608: a prototype key in the code position is not a lookup hit", async () => {
  const store = await drainWith(s3PutError(400, "__proto__"));

  assert.equal(store.failures[0].retryCount, 0);
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8608: an oversize object STILL advances the ladder", async () => {
  const store = await drainWith(s3PutError(400, "EntityTooLarge"));

  assert.equal(
    store.failures[0].retryCount,
    1,
    "an object S3 will never accept keeps the terminal door this refinement must not remove"
  );
  assert.equal(
    store.failures[0].laneStalledSince,
    NOW,
    "ISS-14818 bounds every failure run even when the ladder also advances"
  );
});

test("ISS-8608 STATUS GATE: a 409 still advances the ladder, even carrying an environmental code", async () => {
  const store = await drainWith(s3PutError(409, "RequestTimeout"));

  assert.equal(
    store.failures[0].retryCount,
    1,
    "the refinement declines a status it is not scoped to; it does not answer it"
  );
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8608 STATUS GATE: a 413 still advances the ladder", async () => {
  const store = await drainWith(s3PutError(413, "RequestTimeout"));

  assert.equal(store.failures[0].retryCount, 1);
});

test("ISS-8608 ARM GATE: a control-plane 400 still advances the ladder", async () => {
  const store = await drainWith(
    new TranscriptSyncClientError(
      "/desktop/transcripts/complete returned HTTP 400",
      400
    )
  );

  assert.equal(
    store.failures[0].retryCount,
    1,
    "a deterministic 8 KiB control body the server rejected is still the row's fault"
  );
  assert.equal(store.failures[0].laneStalledSince, NOW);
});

test("ISS-8608: an expired presign is REPORTED as unauthenticated, not target_not_owned", async () => {
  const reasons = await drainCapturingBatchReason(
    s3PutError(403, "ExpiredToken")
  );

  assert.deepEqual(
    reasons,
    [SyncReason.Unauthenticated],
    "a credential/presign failure must not page as a device holding a stale compute target"
  );
});

test("ISS-8608: a mid-part stall is REPORTED as a transport timeout, not validation_failed", async () => {
  const reasons = await drainCapturingBatchReason(
    s3PutError(400, "IncompleteBody")
  );

  assert.deepEqual(
    reasons,
    [SyncReason.TransportTimeout],
    "a stalled socket must not be reported as a rejection of the payload"
  );
});

test("ISS-8608: an oversize object is REPORTED as locally oversized", async () => {
  const reasons = await drainCapturingBatchReason(
    s3PutError(400, "EntityTooLarge")
  );

  assert.deepEqual(reasons, [SyncReason.LocallyOversized]);
});

test("ISS-8608: a control-plane 400 keeps its status-derived reason", async () => {
  const reasons = await drainCapturingBatchReason(
    new TranscriptSyncClientError("complete returned HTTP 400", 400)
  );

  assert.deepEqual(reasons, [SyncReason.ValidationFailed]);
});

test("ISS-8608: the seven codes with a nicer reported name still classify ENVIRONMENTAL", () => {
  const namedEnvironmentalCodes = [
    "AccessDenied",
    "ExpiredToken",
    "InvalidAccessKeyId",
    "RequestTimeTooSkewed",
    "SignatureDoesNotMatch",
    "IncompleteBody",
    "RequestTimeout",
  ];
  for (const code of namedEnvironmentalCodes) {
    for (const status of [400, 403]) {
      assert.equal(
        classifyS3PutFailure(status, code),
        S3PutFailureClass.Environmental,
        `${code} at ${status}: a better telemetry label must not move a code's behaviour`
      );
    }
  }
});

test("ISS-8608: uniform request-skew codes are environmental, not the item's fault", async () => {
  for (const code of ["InvalidArgument", "InvalidDigest"]) {
    const store = await drainWith(s3PutError(400, code));
    assert.equal(
      store.failures[0].retryCount,
      0,
      `${code} would fail identically for every queued row, so it may not charge one`
    );
  }
});
