import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import {
  AgentSessionSyncMode,
  type SyncedComponent,
} from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import { ComponentSyncSendOutcome } from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import {
  COMPONENTS_CHUNK_BYTE_BUDGET,
  COMPONENTS_SYNC_REQUEST_MAX_BYTES,
  chunkComponentsByByteSize,
  createDesktopComponentsClient,
} from "../src/main/dashboard/desktop-components-client.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";

const CLIENT_TAG = "components-sync-client";
const NOW = "2026-07-21T00:00:00.000Z";
const API_ORIGIN = "https://api.closedloop.test";
const COMPUTE_TARGET = "target-chunk";

function clientLogMessages(): string[] {
  return gatewayLog
    .getEntries()
    .filter((e) => e.tag === CLIENT_TAG)
    .map((e) => e.message);
}

function makeComponent(
  externalId: string,
  approxBytes: number
): SyncedComponent {
  const base = {
    externalId,
    componentKind: "mcp",
    componentKey: "myserver",
    harness: null,
    name: null,
    version: null,
    description: null,
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content: "",
    contentHash: null,
    firstSeenAt: NOW,
    lastSeenAt: NOW,
    uninstalledAt: null,
  };
  const overhead = JSON.stringify(base).length;
  const pad = Math.max(0, approxBytes - overhead);
  return { ...base, content: "x".repeat(pad) };
}

function makePayload(components: SyncedComponent[]) {
  return {
    schemaVersion: 1 as const,
    batchId: "batch-chunk",
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: components.length,
    components,
  };
}

function componentsClientOptions(fetchImpl: typeof fetch) {
  return {
    fetch: fetchImpl,
    getAccessToken: () => Promise.resolve<string | null>("access-token"),
    getApiOrigin: () => API_ORIGIN,
    getComputeTargetId: () => COMPUTE_TARGET,
  };
}

function recordingFetch(
  responder: (callIndex: number) => Response = () =>
    new Response(JSON.stringify({ success: true, data: { synced: true } }), {
      status: 200,
    })
) {
  const bodies: string[] = [];
  const fetchImpl = ((_url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    bodies.push(body);
    return Promise.resolve(responder(bodies.length - 1));
  }) as typeof fetch;
  return { fetchImpl, bodies };
}

test("chunkComponentsByByteSize splits by serialized byte size, not element count", () => {
  const components = Array.from({ length: 6 }, (_, i) =>
    makeComponent(`c-${i}`, 100_000)
  );
  const { chunks, oversized } = chunkComponentsByByteSize(components);

  assert.equal(oversized.length, 0);
  assert.ok(chunks.length > 1, `expected >1 chunk, got ${chunks.length}`);

  for (const chunk of chunks) {
    const bodyBytes = new TextEncoder().encode(
      JSON.stringify(makePayload(chunk))
    ).byteLength;
    assert.ok(
      bodyBytes <= COMPONENTS_SYNC_REQUEST_MAX_BYTES,
      `chunk body ${bodyBytes} exceeds cap ${COMPONENTS_SYNC_REQUEST_MAX_BYTES}`
    );
  }

  const flat = chunks.flat();
  assert.equal(flat.length, components.length);
  assert.deepEqual(
    flat.map((c) => c.externalId),
    components.map((c) => c.externalId),
    "order preserved, no drops/dupes"
  );
});

test("chunkComponentsByByteSize isolates a single oversized component", () => {
  const small = makeComponent("small", 1000);
  const huge = makeComponent("huge", COMPONENTS_CHUNK_BYTE_BUDGET + 50_000);
  const small2 = makeComponent("small-2", 1000);

  const { chunks, oversized } = chunkComponentsByByteSize([
    small,
    huge,
    small2,
  ]);

  assert.equal(oversized.length, 1);
  assert.equal(oversized[0].externalId, "huge");
  const flat = chunks.flat().map((c) => c.externalId);
  assert.deepEqual(flat, ["small", "small-2"]);
});

test("sync splits a >256 KiB payload into multiple sub-cap requests; all components sync, no 413", async () => {
  gatewayLog.clear();
  const components = Array.from({ length: 6 }, (_, i) =>
    makeComponent(`c-${i}`, 100_000)
  );
  const { fetchImpl, bodies } = recordingFetch();
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload(components));

  assert.equal(
    result.outcome,
    ComponentSyncSendOutcome.Accepted,
    "all chunks acked → Accepted"
  );
  assert.equal(
    result.firstUnsentChunkIndex,
    null,
    "a fully-accepted batch has no unsent chunk"
  );
  assert.ok(bodies.length > 1, `expected multiple POSTs, got ${bodies.length}`);

  for (const body of bodies) {
    const bytes = new TextEncoder().encode(body).byteLength;
    assert.ok(
      bytes <= COMPONENTS_SYNC_REQUEST_MAX_BYTES,
      `request body ${bytes} exceeds cap ${COMPONENTS_SYNC_REQUEST_MAX_BYTES}`
    );
  }

  const seen = bodies.flatMap(
    (body) =>
      (JSON.parse(body) as { components: { externalId: string }[] }).components
  );
  assert.deepEqual(
    seen.map((c) => c.externalId).sort(),
    components.map((c) => c.externalId).sort()
  );
});

test("sync reports LaneFailure if any chunk fails (atomic cursor advance → whole batch retries)", async () => {
  gatewayLog.clear();
  const components = Array.from({ length: 6 }, (_, i) =>
    makeComponent(`c-${i}`, 100_000)
  );
  const { fetchImpl, bodies } = recordingFetch((i) =>
    i === 1
      ? new Response("boom", { status: 500 })
      : new Response(
          JSON.stringify({ success: true, data: { synced: true } }),
          {
            status: 200,
          }
        )
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload(components));

  assert.equal(
    result.outcome,
    ComponentSyncSendOutcome.LaneFailure,
    "a failed 5xx chunk → LaneFailure (batch not accepted, lane paused)"
  );
  assert.equal(result.firstUnsentChunkIndex, 1, "the second chunk was unsent");
  assert.equal(bodies.length, 2, "aborted after the failing chunk");
  assert.ok(
    clientLogMessages().some((m) => m.includes("chunk 2/")),
    `expected a named chunk-failure log, got: ${JSON.stringify(clientLogMessages())}`
  );
});

test("sync re-run is idempotent: the same batch produces the same chunked requests", async () => {
  const components = Array.from({ length: 6 }, (_, i) =>
    makeComponent(`c-${i}`, 100_000)
  );

  const first = recordingFetch();
  const clientA = createDesktopComponentsClient(
    componentsClientOptions(first.fetchImpl)
  );
  const secondRun = recordingFetch();
  const clientB = createDesktopComponentsClient(
    componentsClientOptions(secondRun.fetchImpl)
  );

  assert.equal(
    (await clientA.sync(makePayload(components))).outcome,
    ComponentSyncSendOutcome.Accepted
  );
  assert.equal(
    (await clientB.sync(makePayload(components))).outcome,
    ComponentSyncSendOutcome.Accepted
  );

  assert.equal(first.bodies.length, secondRun.bodies.length);
  const idsOf = (bodies: string[]) =>
    bodies.map((body) =>
      (JSON.parse(body) as { components: { externalId: string }[] }).components
        .map((c) => c.externalId)
        .join(",")
    );
  assert.deepEqual(idsOf(first.bodies), idsOf(secondRun.bodies));
});

test("FEA-3692: an oversized component sends the sub-cap rest but reports BatchRejected (no cursor advance past dropped data)", async () => {
  gatewayLog.clear();
  const components = [
    makeComponent("ok-1", 1000),
    makeComponent("too-big", COMPONENTS_CHUNK_BYTE_BUDGET + 50_000),
    makeComponent("ok-2", 1000),
  ];
  const { fetchImpl, bodies } = recordingFetch();
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload(components));

  assert.equal(
    result.outcome,
    ComponentSyncSendOutcome.BatchRejected,
    "oversized component present → BatchRejected so the cursor does not advance past it (dead-letter budget charges)"
  );
  const seen = bodies.flatMap(
    (body) =>
      (JSON.parse(body) as { components: { externalId: string }[] }).components
  );
  assert.deepEqual(seen.map((c) => c.externalId).sort(), ["ok-1", "ok-2"]);
  assert.ok(
    !seen.some((c) => c.externalId === "too-big"),
    "oversized component is never placed in a request body"
  );
  assert.ok(
    clientLogMessages().some((m) => m.includes("oversized")),
    `expected an oversized-retained log, got: ${JSON.stringify(clientLogMessages())}`
  );
});

test("FEA-3692: a batch of ONLY oversized components reports BatchRejected (never reports success for dropped data)", async () => {
  gatewayLog.clear();
  const components = [
    makeComponent("huge-1", COMPONENTS_CHUNK_BYTE_BUDGET + 50_000),
    makeComponent("huge-2", COMPONENTS_CHUNK_BYTE_BUDGET + 90_000),
  ];
  const { fetchImpl, bodies } = recordingFetch();
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload(components));

  assert.equal(
    result.outcome,
    ComponentSyncSendOutcome.BatchRejected,
    "all-oversized batch must not report success (cursor stays put, dead-letter budget charges)"
  );
  assert.equal(bodies.length, 0, "no sub-cap chunk to send → no POST emitted");
});

const RETRY_AFTER_SECONDS = "1800";
const RETRY_AFTER_MS = 1_800_000;

test("ISS-9698: a throttled send carries the server's Retry-After to the caller", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response("slow down", {
        status: 429,
        headers: { "Retry-After": RETRY_AFTER_SECONDS },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
  assert.equal(result.retryAfterMs, RETRY_AFTER_MS);
});

test("ISS-9698: a failure with no Retry-After OMITS the hint rather than sending zero", async () => {
  const { fetchImpl } = recordingFetch(
    () => new Response("upstream unavailable", { status: 503 })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
  assert.ok(
    !("retryAfterMs" in result),
    "a server that asked for nothing must leave the staged schedule to own the delay"
  );
});

test("ISS-9698: an unparseable Retry-After degrades to the staged schedule", async () => {
  for (const header of ["soon", "-30", "NaN", "1e999", "1.5"]) {
    const { fetchImpl } = recordingFetch(
      () =>
        new Response("slow down", {
          status: 429,
          headers: { "Retry-After": header },
        })
    );
    const client = createDesktopComponentsClient(
      componentsClientOptions(fetchImpl)
    );

    const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

    assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
    assert.ok(
      !("retryAfterMs" in result),
      `Retry-After: ${header} is not a wait this build can honor, so it must be absent`
    );
  }
});

test("ISS-9698 review: a BatchRejected does NOT carry a Retry-After hint", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response("too large", {
        status: 413,
        headers: { "Retry-After": RETRY_AFTER_SECONDS },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.BatchRejected);
  assert.ok(
    !("retryAfterMs" in result),
    "a permanent per-batch rejection must not carry a lane-wide wait"
  );
});

const SKEW_CODE = "schema_version_unsupported";
const CONTENT_CODE = "validation_failed";

const OBJECT_PROTOTYPE_KEYS = [
  "__proto__",
  "constructor",
  "toString",
  "valueOf",
  "hasOwnProperty",
];

const CAP_PROBE_CHUNK_BYTES = 4096;
const CAP_PROBE_TOTAL_CHUNKS = 64;
const CAP_PROBE_MAX_EXPECTED_CHUNKS = 6;

function codedFailureBody(code: string): string {
  return JSON.stringify({ success: false, error: "rejected", code });
}

test("ISS-8609: a coded content 400 reaches the ITEM ladder instead of deferring forever", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(codedFailureBody(CONTENT_CODE), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.BatchRejected);
  assert.equal(result.reason, SyncReason.ValidationFailed);
});

test("ISS-8609: a coded skew 400 pauses the lane, charges nothing, and is telemetered as a protocol gap", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(codedFailureBody(SKEW_CODE), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
  assert.equal(result.reason, SyncReason.ProtocolUnsupported);
});

test("ISS-8609: a first-party envelope with NO code falls through to the status", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(
        JSON.stringify({
          success: false,
          error: "Invalid component sync payload",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
  assert.equal(result.reason, SyncReason.ValidationFailed);
});

test("ISS-8609: an oversized failure body is declined without parsing", async () => {
  const padded = JSON.stringify({
    success: false,
    error: "x".repeat(16_384),
    code: CONTENT_CODE,
  });
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(padded, {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
});

test("ISS-8609: an oversized failure body is abandoned at the cap, not buffered whole", async () => {
  const chunk = new TextEncoder().encode("x".repeat(CAP_PROBE_CHUNK_BYTES));
  let chunksPulled = 0;
  let cancelled = false;
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (chunksPulled >= CAP_PROBE_TOTAL_CHUNKS) {
              controller.close();
              return;
            }
            chunksPulled++;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      )
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.ok(
    chunksPulled <= CAP_PROBE_MAX_EXPECTED_CHUNKS,
    `expected the reader to stop near the cap, pulled ${chunksPulled} of ${CAP_PROBE_TOTAL_CHUNKS} chunks`
  );
  assert.equal(cancelled, true);
  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
});

test("ISS-8609: a code colliding with an Object prototype key falls back to the status", async () => {
  for (const hostileCode of OBJECT_PROTOTYPE_KEYS) {
    const { fetchImpl } = recordingFetch(
      () =>
        new Response(codedFailureBody(hostileCode), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        })
    );
    const client = createDesktopComponentsClient(
      componentsClientOptions(fetchImpl)
    );

    const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

    assert.equal(
      result.outcome,
      ComponentSyncSendOutcome.LaneFailure,
      hostileCode
    );
    assert.equal(result.reason, SyncReason.ValidationFailed, hostileCode);
  }
});

test("ISS-8609: a code from a body that is not a first-party envelope is refused", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response(JSON.stringify({ code: CONTENT_CODE }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
});

test("ISS-8609: an unparseable body degrades to the status rather than throwing", async () => {
  const { fetchImpl } = recordingFetch(
    () =>
      new Response("<html><body>400 Bad Request</body></html>", {
        status: 400,
        headers: { "Content-Type": "text/html" },
      })
  );
  const client = createDesktopComponentsClient(
    componentsClientOptions(fetchImpl)
  );

  const result = await client.sync(makePayload([makeComponent("c-0", 100)]));

  assert.equal(result.outcome, ComponentSyncSendOutcome.LaneFailure);
  assert.equal(result.reason, SyncReason.ValidationFailed);
});
