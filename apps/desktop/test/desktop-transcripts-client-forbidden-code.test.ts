import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createDesktopTranscriptsClient,
  TranscriptSyncClientError,
} from "../src/main/transcript/desktop-transcripts-client.js";

const WIRE_NOT_OWNED = "transcript_target_not_owned";
const WIRE_POLICY_DISABLED = "transcript_policy_disabled";
const WIRE_FUTURE_CODE = "transcript_some_future_denial";
const FUTURE_CODE_PATTERN = /transcript_some_future_denial/;
const SANITIZED_REMNANT_PATTERN = /evil/;

const SYNC_PLAN_REQUEST = {
  computeTargetId: "ct-1",
  externalSessionId: "sess-1",
  fileKey: "main",
  sourceHarness: "claude",
  sourcePathHash: "hash-1",
  sourceMtime: 1000,
  planEndOffset: 100,
};

async function syncPlanErrorFor(
  response: Response
): Promise<TranscriptSyncClientError> {
  const client = createDesktopTranscriptsClient({
    fetch: () =>
      Promise.resolve(response) as unknown as ReturnType<typeof fetch>,
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.test",
  });
  try {
    await client.syncPlan(
      SYNC_PLAN_REQUEST as unknown as Parameters<
        ReturnType<typeof createDesktopTranscriptsClient>["syncPlan"]
      >[0]
    );
  } catch (error) {
    if (error instanceof TranscriptSyncClientError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected syncPlan to reject");
}

function forbiddenBody(code?: string): Response {
  return new Response(
    JSON.stringify({
      success: false,
      error: "Forbidden",
      ...(code && { code }),
    }),
    { status: 403, headers: { "Content-Type": "application/json" } }
  );
}

test("ISS-8599: a policy-denied 403 resolves to the PolicyDisabled code", async () => {
  const error = await syncPlanErrorFor(forbiddenBody(WIRE_POLICY_DISABLED));

  assert.equal(error.status, 403);
  assert.equal(error.forbiddenCode, WIRE_POLICY_DISABLED);
});

test("ISS-8599: an ownership 403 resolves to the NotOwned code", async () => {
  const error = await syncPlanErrorFor(forbiddenBody(WIRE_NOT_OWNED));

  assert.equal(error.status, 403);
  assert.equal(error.forbiddenCode, WIRE_NOT_OWNED);
});

test("ISS-8599: the two 403 codes are distinguishable, not one value", async () => {
  const policy = await syncPlanErrorFor(forbiddenBody(WIRE_POLICY_DISABLED));
  const ownership = await syncPlanErrorFor(forbiddenBody(WIRE_NOT_OWNED));

  assert.notEqual(policy.forbiddenCode, ownership.forbiddenCode);
});

test("ISS-8599: a 403 from a server that sends no code stays uncoded", async () => {
  const error = await syncPlanErrorFor(
    new Response("Forbidden", { status: 403 })
  );

  assert.equal(error.status, 403);
  assert.equal(error.forbiddenCode, undefined);
});

test("ISS-8599: a 403 whose envelope omits `code` stays uncoded", async () => {
  const error = await syncPlanErrorFor(forbiddenBody());

  assert.equal(error.forbiddenCode, undefined);
});

test("ISS-8599: an unrecognized code is not acted on, but is named in the message", async () => {
  const error = await syncPlanErrorFor(forbiddenBody(WIRE_FUTURE_CODE));

  assert.equal(
    error.forbiddenCode,
    undefined,
    "a class this build cannot name must fall back to the bare-403 classification"
  );
  assert.match(error.message, FUTURE_CODE_PATTERN);
});

test("ISS-8599: an unrecognized code is stripped of control characters", async () => {
  const error = await syncPlanErrorFor(
    forbiddenBody("evil\n2026-01-01 FATAL forged\u001B[31m")
  );

  assert.equal(error.forbiddenCode, undefined);
  assert.ok(
    !(error.message.includes("\n") || error.message.includes("\u001B")),
    "a newline or ESC must never survive into the log line"
  );
  assert.match(error.message, SANITIZED_REMNANT_PATTERN);
});

test("ISS-8599: a coded non-403 acquires no forbiddenCode", async () => {
  const error = await syncPlanErrorFor(
    new Response(
      JSON.stringify({
        success: false,
        error: "Bad",
        code: WIRE_POLICY_DISABLED,
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    )
  );

  assert.equal(error.status, 400);
  assert.equal(error.forbiddenCode, undefined);
});

test("ISS-8599: a proxy 403 carrying a bare `code` is not treated as a denial", async () => {
  const error = await syncPlanErrorFor(
    new Response(JSON.stringify({ code: WIRE_POLICY_DISABLED }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    })
  );

  assert.equal(error.status, 403);
  assert.equal(
    error.forbiddenCode,
    undefined,
    "only OUR failure envelope may freeze the lane's retry budget"
  );
});

test("ISS-8599: a 403 body claiming success carries no denial code", async () => {
  const error = await syncPlanErrorFor(
    new Response(
      JSON.stringify({ success: true, code: WIRE_NOT_OWNED, error: "Nope" }),
      { status: 403, headers: { "Content-Type": "application/json" } }
    )
  );

  assert.equal(error.forbiddenCode, undefined);
});
