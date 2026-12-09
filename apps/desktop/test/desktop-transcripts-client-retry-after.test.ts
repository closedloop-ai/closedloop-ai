import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createDesktopTranscriptsClient,
  TranscriptSyncClientError,
} from "../src/main/transcript/desktop-transcripts-client.js";
import { s3UploadError } from "./helpers/transcript-s3-upload-fixtures.js";

const S3_SLOW_DOWN = /SlowDown/;

const SYNC_PLAN_REQUEST = {
  computeTargetId: "ct-1",
  externalSessionId: "sess-1",
  fileKey: "main",
  sourceHarness: "claude",
  sourcePathHash: "hash-1",
  sourceMtime: 1000,
  planEndOffset: 100,
} as const;

function clientAnswering(headers: Record<string, string>) {
  return createDesktopTranscriptsClient({
    fetch: () =>
      Promise.resolve(
        new Response("upstream unavailable", { status: 503, headers })
      ) as unknown as ReturnType<typeof fetch>,
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.test",
  });
}

async function syncPlanError(
  headers: Record<string, string>
): Promise<TranscriptSyncClientError> {
  try {
    await clientAnswering(headers).syncPlan(
      SYNC_PLAN_REQUEST as unknown as Parameters<
        ReturnType<typeof createDesktopTranscriptsClient>["syncPlan"]
      >[0]
    );
  } catch (error) {
    if (error instanceof TranscriptSyncClientError) {
      return error;
    }
    throw new Error(
      `the control plane must throw its own typed error, got ${String(error)}`
    );
  }
  throw new Error("syncPlan resolved on a 503");
}

test("ISS-8689: a 503 carrying Retry-After surfaces it on the thrown error", async () => {
  const error = await syncPlanError({ "Retry-After": "3600" });

  assert.equal(
    error.status,
    503,
    "the status is still the class discriminator"
  );
  assert.equal(
    error.retryAfterMs,
    3_600_000,
    "and the header is what tells a configuration outage from a transient one"
  );
});

test("ISS-8689: a short Retry-After surfaces too, so the transient case is distinguishable", async () => {
  const error = await syncPlanError({ "Retry-After": "60" });

  assert.equal(error.retryAfterMs, 60_000);
});

test("ISS-8689: an OLD server sending no Retry-After leaves it undefined", async () => {
  const error = await syncPlanError({});

  assert.equal(error.retryAfterMs, undefined);
  assert.equal(error.status, 503, "the pre-existing signal is unaffected");
});

test("ISS-8689: an unparseable Retry-After is dropped, not guessed at", async () => {
  const error = await syncPlanError({ "Retry-After": "soon" });

  assert.equal(error.retryAfterMs, undefined);
});

test("ISS-8689: the header read does not disturb the pre-existing 4xx path", async () => {
  const client = createDesktopTranscriptsClient({
    fetch: () =>
      Promise.resolve(
        new Response("stale", { status: 409 })
      ) as unknown as ReturnType<typeof fetch>,
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.test",
  });

  await assert.rejects(
    () =>
      client.syncPlan(
        SYNC_PLAN_REQUEST as unknown as Parameters<typeof client.syncPlan>[0]
      ),
    (error: unknown) =>
      error instanceof TranscriptSyncClientError &&
      error.status === 409 &&
      error.retryAfterMs === undefined &&
      error.message.includes("/desktop/transcripts/sync-plan returned HTTP 409")
  );
});

test("a control-plane 401 invalidates the exact rejected session token", async () => {
  const invalidations: string[] = [];
  const client = createDesktopTranscriptsClient({
    fetch: () =>
      Promise.resolve(
        new Response("unauthorized", { status: 401 })
      ) as unknown as ReturnType<typeof fetch>,
    getAccessToken: () => Promise.resolve("transcript-token"),
    getApiOrigin: () => "https://api.test",
    onUnauthorized: (rejectedToken) => {
      invalidations.push(rejectedToken);
    },
  });

  await assert.rejects(
    () =>
      client.syncPlan(
        SYNC_PLAN_REQUEST as unknown as Parameters<typeof client.syncPlan>[0]
      ),
    (error: unknown) =>
      error instanceof TranscriptSyncClientError && error.status === 401
  );

  assert.deepEqual(invalidations, ["transcript-token"]);
});

const uploadError = (headers: Record<string, string>) =>
  s3UploadError({ headers });

test("ISS-8689: a direct-upload 503 carries Retry-After like a control POST does", async () => {
  const error = await uploadError({ "Retry-After": "3600" });

  assert.equal(error.status, 503, "the status still routes the failure class");
  assert.equal(
    error.retryAfterMs,
    3_600_000,
    "the upload half honors the same minimum the control half does"
  );
  assert.match(
    error.message,
    S3_SLOW_DOWN,
    "and the S3 body snippet is still folded in — the header read replaces nothing"
  );
});

test("ISS-8689: a direct upload with no Retry-After leaves the schedule to the lane", async () => {
  const error = await uploadError({});

  assert.equal(error.retryAfterMs, undefined);
  assert.equal(error.status, 503);
});
