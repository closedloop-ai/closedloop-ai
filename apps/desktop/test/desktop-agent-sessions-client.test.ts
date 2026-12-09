import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import {
  AgentSessionSyncMode,
  DesktopAgentSessionsSyncErrorCode,
  SYNC_CONTENT_ENCODING_HEADER,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { DesktopClientAttributionHeader } from "@repo/api/src/types/desktop-client-attribution";
import { test } from "vitest";
import type { AgentSessionSyncTransportPayload } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { AgentSessionSyncTransportError } from "../src/main/agent-sync/agent-session-sync-service-helpers.js";
import {
  AGENT_SESSIONS_HTTP_REQUEST_TIMEOUT_MS,
  createDesktopAgentSessionsClient,
} from "../src/main/agent-sync/desktop-agent-sessions-client.js";
import {
  DesktopAgentSessionsAckReason,
  UNKNOWN_ACK_REASON,
} from "../src/main/cloud/cloud-protocol.js";
import {
  resetDesktopClientAttribution,
  setDesktopClientAttributionResolver,
} from "../src/main/util/desktop-client-attribution-provider.js";

const TOKEN = "session-token-1";
const ORIGIN = "https://api.example.test";
const TARGET = "target-1";
const NETWORK_FAILURE_PATTERN = /fetch failed/;
const ORIGIN_UNAVAILABLE_PATTERN = /API origin unavailable/;
const BIGINT_SERIALIZE_PATTERN = /BigInt/;

function makeBatch(): AgentSessionSyncTransportPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "batch-1",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 0,
    sessions: [],
  };
}

type FetchCall = { url: URL; init: RequestInit };

function makeClient(
  respond: (url: URL, init: RequestInit) => Response | Promise<Response>,
  overrides?: {
    getAccessToken?: () => Promise<string | null>;
    getApiOrigin?: () => string | undefined;
    onUnauthorized?: (rejectedToken: string) => void;
  }
): {
  client: ReturnType<typeof createDesktopAgentSessionsClient>;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  const client = createDesktopAgentSessionsClient({
    fetch: ((input: URL | RequestInfo, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      calls.push({ url, init: init ?? {} });
      return Promise.resolve(respond(url, init ?? {}));
    }) as typeof fetch,
    getAccessToken: overrides?.getAccessToken ?? (async () => TOKEN),
    getApiOrigin: overrides?.getApiOrigin ?? (() => ORIGIN),
    onUnauthorized: overrides?.onUnauthorized,
  });
  return { client, calls };
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

test("FEA-3425: accepted batch resolves to an accepted ack over the authenticated route", async () => {
  const { client, calls } = makeClient(() =>
    jsonResponse(200, { success: true, data: { synced: true } })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, { accepted: true });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url.origin, ORIGIN);
  assert.equal(url.pathname, "/desktop/agent-sessions/sync");
  assert.equal(url.searchParams.get("computeTargetId"), TARGET);
  assert.equal(init.method, "POST");
  const headers = init.headers as Record<string, string>;
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(String(init.body)), makeBatch());
});

test("goal stage 2: a success response carrying acceptedSessionIds surfaces them on the ack", async () => {
  const { client } = makeClient(() =>
    jsonResponse(200, {
      success: true,
      data: { synced: true, acceptedSessionIds: ["s-1", "s-2"] },
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: true,
    acceptedSessionIds: ["s-1", "s-2"],
  });
});

test("goal stage 2: a legacy success response (no echo) yields an ack WITHOUT the field — omission preserved, not undefined", async () => {
  const { client } = makeClient(() =>
    jsonResponse(200, { success: true, data: { synced: true } })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, { accepted: true });
  assert.ok(
    !Object.hasOwn(ack, "acceptedSessionIds"),
    "the field is omitted entirely on a legacy-shape response"
  );
});

test("FEA-3425: a missing session token short-circuits to unauthenticated without touching the network", async () => {
  const { client, calls } = makeClient(
    () => jsonResponse(200, { success: true, data: { synced: true } }),
    { getAccessToken: async () => null }
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.Unauthenticated,
  });
  assert.equal(calls.length, 0);
});

test("FEA-3425: a thrown token read maps to unauthenticated without touching the network", async () => {
  const { client, calls } = makeClient(
    () => jsonResponse(200, { success: true, data: { synced: true } }),
    {
      getAccessToken: () => Promise.reject(new Error("keychain unavailable")),
    }
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.Unauthenticated,
  });
  assert.equal(calls.length, 0);
});

test("FEA-3425: HTTP 401 maps to unauthenticated", async () => {
  const { client } = makeClient(() =>
    jsonResponse(401, { success: false, error: "Unauthorized" })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.Unauthenticated,
  });
});

test("FEA-3425: HTTP 401 reports the rejected credential via onUnauthorized; other statuses never do", async () => {
  const invalidations: string[] = [];
  const onUnauthorized = (rejectedToken: string) => {
    invalidations.push(rejectedToken);
  };
  const { client } = makeClient(
    () => jsonResponse(401, { success: false, error: "Unauthorized" }),
    { onUnauthorized }
  );

  await client.sendBatch(makeBatch(), TARGET);
  assert.deepEqual(invalidations, [TOKEN]);

  const { client: forbiddenClient } = makeClient(
    () => jsonResponse(403, { success: false, error: "Forbidden" }),
    { onUnauthorized }
  );

  await forbiddenClient.sendBatch(makeBatch(), TARGET);
  assert.deepEqual(
    invalidations,
    [TOKEN],
    "a non-401 failure must not invalidate the cached credential"
  );
});

test("FEA-3425: coded 403 feature_disabled maps to feature-disabled", async () => {
  const { client } = makeClient(() =>
    jsonResponse(403, {
      success: false,
      error: "Forbidden",
      code: DesktopAgentSessionsSyncErrorCode.FeatureDisabled,
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.FeatureDisabled,
  });
});

test("FEA-3425: coded 403 target_not_owned maps to target-not-owned", async () => {
  const { client } = makeClient(() =>
    jsonResponse(403, {
      success: false,
      error: "Forbidden",
      code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.TargetNotOwned,
  });
});

test("FEA-3425: an UNCODED 403 (pre-FEA-3425 server) maps to target-not-owned, never feature-disabled", async () => {
  const { client } = makeClient(() =>
    jsonResponse(403, { success: false, error: "Forbidden" })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.TargetNotOwned,
  });
});

test("FEA-3425: 400 and 413 map to validation-failed", async () => {
  for (const status of [400, 413]) {
    const { client } = makeClient(() =>
      jsonResponse(status, { success: false, error: "rejected" })
    );

    const ack = await client.sendBatch(makeBatch(), TARGET);

    assert.deepEqual(ack, {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
  }
});

test("FEA-3425: 429 maps to rate-limited", async () => {
  const { client } = makeClient(() =>
    jsonResponse(429, {
      success: false,
      error: "Rate limited",
      code: DesktopAgentSessionsSyncErrorCode.RateLimited,
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.RateLimited,
  });
});

test("ISS-10014: a 429 carrying Retry-After puts the parsed wait on the ack", async () => {
  const { client } = makeClient(() =>
    jsonResponse(
      429,
      {
        success: false,
        error: "Rate limited",
        code: DesktopAgentSessionsSyncErrorCode.RateLimited,
      },
      { "Retry-After": "600" }
    )
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(
    ack,
    {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
      retryAfterMs: 600_000,
    },
    "the delta-seconds form is read off the real response headers and carried in ms"
  );
});

test("ISS-10014: an unreadable Retry-After yields no hint rather than a fabricated one", async () => {
  const { client } = makeClient(() =>
    jsonResponse(
      429,
      {
        success: false,
        error: "Rate limited",
        code: DesktopAgentSessionsSyncErrorCode.RateLimited,
      },
      { "Retry-After": "soon" }
    )
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(
    ack,
    {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    },
    "a header we cannot parse is not evidence of any wait — inferring one from garbage is what the parser returns undefined to avoid"
  );
});

test("ISS-10014: the hint rides every rejection, including one the dispatch will not act on", async () => {
  const { client } = makeClient(() =>
    jsonResponse(
      400,
      {
        success: false,
        error: "Invalid",
        code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
      },
      { "Retry-After": "600" }
    )
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(
    ack,
    {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
      retryAfterMs: 600_000,
    },
    "the transport reports what the server said; the validation branch of the dispatch simply never reads it"
  );
});

test("FEA-3425: 5xx (coded or not) and unexpected statuses map to ingestion-failed", async () => {
  for (const [status, body] of [
    [
      500,
      {
        success: false,
        error: "boom",
        code: DesktopAgentSessionsSyncErrorCode.IngestionFailed,
      },
    ],
    [
      500,
      {
        success: false,
        error: "boom",
        code: DesktopAgentSessionsSyncErrorCode.InternalError,
      },
    ],
    [502, { success: false, error: "bad gateway" }],
    [404, { success: false, error: "not found" }],
  ] as const) {
    const { client } = makeClient(() => jsonResponse(status, body));

    const ack = await client.sendBatch(makeBatch(), TARGET);

    assert.deepEqual(ack, {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
  }
});

test("ISS-8595: a code NEITHER contract in this build knows survives as the version-skew class", async () => {
  const { client } = makeClient(() =>
    jsonResponse(503, {
      success: false,
      error: "quota exceeded for this tenant",
      code: "tenant_quota_exhausted",
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: UNKNOWN_ACK_REASON,
    unrecognizedReason: "tenant_quota_exhausted",
  });
});

test("ISS-10014: an unknown code on a non-environmental status keeps the server's Retry-After", async () => {
  const { client } = makeClient(() =>
    jsonResponse(
      422,
      {
        success: false,
        error: "quota exceeded for this tenant",
        code: "tenant_quota_exhausted",
      },
      { "Retry-After": "600" }
    )
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(
    ack,
    {
      accepted: false,
      reason: UNKNOWN_ACK_REASON,
      retryAfterMs: 600_000,
      unrecognizedReason: "tenant_quota_exhausted",
    },
    "a newer server's unknown rejection class reaches the stall fold WITH the wait it asked for, not on the lane's own faster schedule"
  );
});

test("ISS-8595: a code the ROUTE contract already declares is not mistaken for skew", async () => {
  for (const errorCode of Object.values(DesktopAgentSessionsSyncErrorCode)) {
    const { client } = makeClient(() =>
      jsonResponse(500, { success: false, error: "boom", code: errorCode })
    );

    const ack = await client.sendBatch(makeBatch(), TARGET);

    assert.deepEqual(
      ack,
      {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.IngestionFailed,
      },
      `${errorCode} is a known route code and must keep its bounded classification`
    );
  }
});

test("ISS-8595: a recognized STATUS keeps its classification even when the body names a newer code", async () => {
  const { client } = makeClient(() =>
    jsonResponse(400, {
      success: false,
      error: "bad",
      code: "schema_v9_violation",
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.ValidationFailed,
  });
});

test("FEA-3425: a 2xx with an unrecognizable body maps to ingestion-failed, not accepted", async () => {
  const { client } = makeClient(
    () => new Response("<html>proxy page</html>", { status: 200 })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.IngestionFailed,
  });
});

test("ISS-5088: a CLIENT-side abort maps to transport-timeout, not ack-timeout", async () => {
  assert.equal(AGENT_SESSIONS_HTTP_REQUEST_TIMEOUT_MS, 30_000);
  const { client } = makeClient(() => {
    throw new DOMException("timed out", "TimeoutError");
  });

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.TransportTimeout,
  });
});

test("ISS-5088: an HTTP 408 on the response still maps to ack-timeout", async () => {
  const { client } = makeClient(() =>
    jsonResponse(408, { success: false, error: "Request Timeout" })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.AckTimeout,
  });
});

test("ISS-10602: a network failure THROWS typed as a transport throw, so the lane defers instead of the row", async () => {
  const { client } = makeClient(() => {
    throw new TypeError("fetch failed");
  });

  await assert.rejects(
    () => client.sendBatch(makeBatch(), TARGET),
    (error: unknown) =>
      error instanceof AgentSessionSyncTransportError &&
      NETWORK_FAILURE_PATTERN.test(error.message)
  );
});

test("ISS-10602: a missing API origin THROWS typed as a transport throw, never an unauthenticated defer", async () => {
  const { client, calls } = makeClient(
    () => jsonResponse(200, { success: true, data: { synced: true } }),
    { getApiOrigin: () => undefined }
  );

  await assert.rejects(
    () => client.sendBatch(makeBatch(), TARGET),
    (error: unknown) =>
      error instanceof AgentSessionSyncTransportError &&
      ORIGIN_UNAVAILABLE_PATTERN.test(error.message)
  );
  assert.equal(calls.length, 0);
});

test("ISS-10602: a batch that cannot be encoded throws RAW, never typed as a transport throw", async () => {
  const { client, calls } = makeClient(() =>
    jsonResponse(200, { success: true, data: { synced: true } })
  );
  const unencodable = Object.assign(makeBatch(), { unencodable: 1n });

  await assert.rejects(
    () => client.sendBatch(unencodable, TARGET),
    (error: unknown) =>
      error instanceof TypeError &&
      !(error instanceof AgentSessionSyncTransportError) &&
      BIGINT_SERIALIZE_PATTERN.test(error.message)
  );
  assert.equal(
    calls.length,
    0,
    "an unencodable batch never reaches the network"
  );
});

test("FEA-4138: compress option gzips the body and stamps Content-Encoding: gzip", async () => {
  const { client, calls } = makeClient(() =>
    jsonResponse(200, { success: true, data: { synced: true } })
  );
  const batch: AgentSessionSyncTransportPayload = {
    ...makeBatch(),
    encoding: SyncPayloadEncoding.Gzip,
  };

  const ack = await client.sendBatch(batch, TARGET, { compress: true });

  assert.deepEqual(ack, { accepted: true });
  const { init } = calls[0];
  const headers = init.headers as Record<string, string>;
  assert.equal(headers[SYNC_CONTENT_ENCODING_HEADER], SyncPayloadEncoding.Gzip);
  const bodyBytes = Buffer.from(init.body as Uint8Array);
  assert.notEqual(bodyBytes.toString("utf8"), JSON.stringify(batch));
  assert.deepEqual(JSON.parse(gunzipSync(bodyBytes).toString("utf8")), batch);
});

test("FEA-4138 skew: without the compress option the body stays plain JSON with no encoding header", async () => {
  const { client, calls } = makeClient(() =>
    jsonResponse(200, { success: true, data: { synced: true } })
  );

  await client.sendBatch(makeBatch(), TARGET);

  const { init } = calls[0];
  const headers = init.headers as Record<string, string>;
  assert.equal(headers[SYNC_CONTENT_ENCODING_HEADER], undefined);
  assert.deepEqual(JSON.parse(String(init.body)), makeBatch());
});

test("ISS-5090: a coded 400 carries the server's field/path detail onto the ack", async () => {
  const { client } = makeClient(() =>
    jsonResponse(400, {
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
      details: { reason: "session_count_mismatch" },
    })
  );

  const ack = await client.sendBatch(makeBatch(), TARGET);

  assert.deepEqual(ack, {
    accepted: false,
    reason: DesktopAgentSessionsAckReason.ValidationFailed,
    detail: "session_count_mismatch",
  });
});

test("ISS-5090 skew: a 400 without a usable detail omits the key entirely", async () => {
  for (const body of [
    {
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
    },
    {
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
      details: { reason: 42 },
    },
    {
      success: false,
      error: "Invalid agent-session sync payload",
      code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
      details: "not-an-object",
    },
  ]) {
    const { client } = makeClient(() => jsonResponse(400, body));

    const ack = await client.sendBatch(makeBatch(), TARGET);

    assert.deepEqual(ack, {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
    assert.equal(
      Object.hasOwn(ack, "detail"),
      false,
      `an absent/unusable detail must not add the key: ${JSON.stringify(body)}`
    );
  }
});

test("sync request carries the published Desktop install and build", async () => {
  resetDesktopClientAttribution();
  setDesktopClientAttributionResolver(() => ({
    installationId: "019c26aa-3c11-7bb2-8f04-1d7e5a9c3311",
    clientVersion: "1.24.3",
  }));
  const requests: RequestInit[] = [];
  const client = createDesktopAgentSessionsClient({
    fetch: ((_url: string | URL | Request, init?: RequestInit) => {
      requests.push(init ?? {});
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: {} }), {
          status: 200,
        })
      );
    }) as typeof fetch,
    getAccessToken: () => Promise.resolve(TOKEN),
    getApiOrigin: () => ORIGIN,
  });

  await client.sendBatch(makeBatch(), TARGET);

  const headers = requests[0]?.headers as Record<string, string>;
  assert.equal(
    headers[DesktopClientAttributionHeader.InstallationId],
    "019c26aa-3c11-7bb2-8f04-1d7e5a9c3311"
  );
  assert.equal(headers[DesktopClientAttributionHeader.ClientVersion], "1.24.3");
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
  resetDesktopClientAttribution();
});

test("sync request omits attribution entirely when none was published", async () => {
  resetDesktopClientAttribution();
  const requests: RequestInit[] = [];
  const client = createDesktopAgentSessionsClient({
    fetch: ((_url: string | URL | Request, init?: RequestInit) => {
      requests.push(init ?? {});
      return Promise.resolve(
        new Response(JSON.stringify({ success: true, data: {} }), {
          status: 200,
        })
      );
    }) as typeof fetch,
    getAccessToken: () => Promise.resolve(TOKEN),
    getApiOrigin: () => ORIGIN,
  });

  await client.sendBatch(makeBatch(), TARGET);

  const headers = requests[0]?.headers as Record<string, string>;
  assert.equal(
    Object.hasOwn(headers, DesktopClientAttributionHeader.InstallationId),
    false
  );
  assert.equal(
    Object.hasOwn(headers, DesktopClientAttributionHeader.ClientVersion),
    false
  );
  assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
});
