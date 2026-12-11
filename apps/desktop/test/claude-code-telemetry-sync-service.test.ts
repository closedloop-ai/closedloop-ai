import assert from "node:assert/strict";
import {
  CLAUDE_CODE_TELEMETRY_TEXT_MAX,
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES,
  type DesktopClaudeCodeDropCounterInput,
  type DesktopClaudeCodeSessionTelemetryInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { test } from "vitest";
import {
  buildClaudeCodeTelemetrySyncSourceKey,
  ClaudeCodeTelemetrySyncService,
  type ClaudeCodeTelemetrySyncStore,
  resolveClaudeCodeTelemetrySyncStore,
} from "../src/main/agent-sync/claude-code-telemetry-sync-service.js";
import {
  createDesktopClaudeCodeTelemetryClient,
  type DesktopClaudeCodeTelemetryClientResult,
} from "../src/main/dashboard/desktop-claude-code-telemetry-client.js";
import { createClaudeCodeTelemetrySyncDelegates } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { boundClaudeCodeTelemetryPayload } from "../src/main/otel/claude-code-telemetry-payload-bound.js";

const TARGET_ID = "target-1";
const SESSION_ID = "session-1";
const OBSERVED_TO = "2026-09-21T00:00:00.000Z";
const ATTRIBUTION_DIGEST = "digest-1";
const SOURCE_KEY = buildClaudeCodeTelemetrySyncSourceKey(TARGET_ID);

function sessionPayload(): DesktopClaudeCodeSessionTelemetryInput {
  return {
    externalSessionId: SESSION_ID,
    harness: "claude",
    costEventCount: 3,
    components: [],
  };
}

const DROP_COUNTER: DesktopClaudeCodeDropCounterInput = {
  harness: "claude",
  reason: "receiver_backpressure",
  droppedCount: "7",
  firstObservedAt: OBSERVED_TO,
  lastObservedAt: OBSERVED_TO,
};

type Recorded = {
  delivered: {
    sessionId: string;
    observedTo: string;
    attributionDigest: string | null;
  }[];
  rejections: string[];
  abandoned: { sessionId: string; reason: string }[];
  countersDelivered: string[][];
};

function fakeStore(): { store: ClaudeCodeTelemetrySyncStore; log: Recorded } {
  const log: Recorded = {
    delivered: [],
    rejections: [],
    abandoned: [],
    countersDelivered: [],
  };
  const attempts = new Map<string, number>();
  const deferrals = new Map<string, number>();
  return {
    log,
    store: {
      loadPendingSessions: () =>
        Promise.resolve([
          {
            sessionId: SESSION_ID,
            session: sessionPayload(),
            observedTo: OBSERVED_TO,
            attributionDigest: ATTRIBUTION_DIGEST,
          },
        ]),
      loadDropCounters: () =>
        Promise.resolve({ counters: [], undelivered: false }),
      markDropCountersDelivered: (counters) => {
        log.countersDelivered.push(counters.map((c) => c.droppedCount));
        return Promise.resolve();
      },
      recordDelivered: (
        _sourceKey,
        sessionId,
        observedTo,
        attributionDigest
      ) => {
        log.delivered.push({ sessionId, observedTo, attributionDigest });
        return Promise.resolve();
      },
      recordRejection: (_sourceKey, sessionId) => {
        const next = (attempts.get(sessionId) ?? 0) + 1;
        attempts.set(sessionId, next);
        log.rejections.push(sessionId);
        return Promise.resolve(next);
      },
      recordSessionAbsent: (_sourceKey, sessionId) => {
        const next = (deferrals.get(sessionId) ?? 0) + 1;
        deferrals.set(sessionId, next);
        return Promise.resolve(next);
      },
      recordAbandoned: (_sourceKey, sessionId, _observedTo, reason) => {
        log.abandoned.push({ sessionId, reason });
        return Promise.resolve();
      },
    },
  };
}

function serviceWith(
  store: ClaudeCodeTelemetrySyncStore,
  results: DesktopClaudeCodeTelemetryClientResult[]
): { service: ClaudeCodeTelemetrySyncService; sent: number[] } {
  const sent: number[] = [];
  let index = 0;
  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    sendSession: () => {
      sent.push(index);
      const result = results[Math.min(index, results.length - 1)];
      index += 1;
      return Promise.resolve(result);
    },
    log: () => {},
  });
  return { service, sent };
}

test("ISS-10717: an accepted ack is the only thing that advances the watermark", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [
    {
      kind: "ack",
      ack: {
        accepted: true,
        protocolVersion: 1,
        externalSessionId: SESSION_ID,
      },
    },
  ]);

  await service.syncOnce();

  assert.deepEqual(log.delivered, [
    {
      sessionId: SESSION_ID,
      observedTo: OBSERVED_TO,
      attributionDigest: ATTRIBUTION_DIGEST,
    },
  ]);
  assert.deepEqual(log.rejections, []);
});

test("ISS-10717: an older API's 501 defers without touching the session's budget", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [
    { kind: "unavailable", status: 501 },
  ]);

  await service.syncOnce();
  await service.syncOnce();
  await service.syncOnce();

  assert.deepEqual(log.rejections, []);
  assert.deepEqual(log.abandoned, []);
  assert.deepEqual(log.delivered, []);
});

test("ISS-10717: a transport failure defers without touching the budget either", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [
    { kind: "retry", error: "socket hang up" },
  ]);

  await service.syncOnce();
  await service.syncOnce();
  await service.syncOnce();

  assert.deepEqual(log.rejections, []);
  assert.deepEqual(log.abandoned, []);
});

test("ISS-10717: a repeated payload rejection is charged and finally passed", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [{ kind: "rejected", status: 400 }]);

  await service.syncOnce();
  await service.syncOnce();
  assert.equal(log.abandoned.length, 0);

  await service.syncOnce();

  assert.equal(log.rejections.length, 3);
  assert.equal(log.abandoned.length, 1);
  assert.equal(log.abandoned[0]?.reason, "payload_rejected");
  assert.deepEqual(log.delivered, []);
});

test("ISS-10717: a not-yet-synced session defers without spending budget", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [
    {
      kind: "ack",
      ack: {
        accepted: false,
        protocolVersion: 1,
        externalSessionId: SESSION_ID,
        reason: "session_not_found",
      },
    },
  ]);

  await service.syncOnce();
  await service.syncOnce();
  await service.syncOnce();

  assert.equal(log.rejections.length, 0);
  assert.equal(log.abandoned.length, 0);
  assert.equal(log.delivered.length, 0);
});

test("ISS-10717: a session the cloud never grows a row for is eventually passed", async () => {
  const { store, log } = fakeStore();
  const { service } = serviceWith(store, [
    {
      kind: "ack",
      ack: {
        accepted: false,
        protocolVersion: 1,
        externalSessionId: SESSION_ID,
        reason: "session_not_found",
      },
    },
  ]);

  for (let tick = 0; tick < 20; tick += 1) {
    await service.syncOnce();
  }

  assert.equal(log.rejections.length, 0);
  assert.equal(log.abandoned.length, 1);
  assert.equal(log.abandoned[0]?.reason, "session_absent");
});

test("ISS-10717: the cursor is scoped to the compute target", () => {
  assert.equal(SOURCE_KEY, "claude_code_telemetry:target-1");
  assert.notEqual(
    SOURCE_KEY,
    buildClaudeCodeTelemetrySyncSourceKey("other-target")
  );
});

test("ISS-10717: a session that keeps 5xx-ing does not hold the head of the page forever", async () => {
  const delivered: string[] = [];
  const store: ClaudeCodeTelemetrySyncStore = {
    loadPendingSessions: () =>
      Promise.resolve([
        {
          sessionId: "wedged",
          session: { ...sessionPayload(), externalSessionId: "wedged" },
          observedTo: OBSERVED_TO,
          attributionDigest: ATTRIBUTION_DIGEST,
        },
        {
          sessionId: "healthy",
          session: { ...sessionPayload(), externalSessionId: "healthy" },
          observedTo: OBSERVED_TO,
          attributionDigest: ATTRIBUTION_DIGEST,
        },
      ]),
    loadDropCounters: () =>
      Promise.resolve({ counters: [], undelivered: false }),
    markDropCountersDelivered: () => Promise.resolve(),
    recordDelivered: (_sourceKey, sessionId) => {
      delivered.push(sessionId);
      return Promise.resolve();
    },
    recordRejection: () => Promise.resolve(1),
    recordSessionAbsent: () => Promise.resolve(1),
    recordAbandoned: () => Promise.resolve(),
  };

  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    sendSession: ({ session }) =>
      Promise.resolve(
        session?.externalSessionId === "wedged"
          ? { kind: "retry", status: 500, error: "boom" }
          : {
              kind: "ack",
              ack: {
                accepted: true,
                protocolVersion: 1,
                externalSessionId: "healthy",
              },
            }
      ),
    log: () => {},
  });

  await service.syncOnce();
  await service.syncOnce();
  assert.deepEqual(delivered, []);

  await service.syncOnce();
  assert.deepEqual(delivered, ["healthy"]);
});

test("ISS-10717: an oversized rollup is shed to the route's cap, not sent to a 413", () => {
  const wide = "w".repeat(CLAUDE_CODE_TELEMETRY_TEXT_MAX);
  const session: DesktopClaudeCodeSessionTelemetryInput = {
    ...sessionPayload(),
    components: Array.from({ length: 200 }, (_component, index) => ({
      attributionKey: `${wide}-${index}`.slice(
        0,
        CLAUDE_CODE_TELEMETRY_TEXT_MAX
      ),
      attributionSource: wide,
      agentName: wide,
      skillName: wide,
      pluginName: wide,
      mcpServerName: wide,
      mcpToolName: wide,
      querySource: wide,
      speed: wide,
      effort: wide,
      costEventCount: 1,
      costUsd: "1.000000",
    })),
  };

  const before = Buffer.byteLength(JSON.stringify(session), "utf8");
  assert.ok(
    before > DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES,
    "fixture must actually exceed the cap"
  );

  const bounded = boundClaudeCodeTelemetryPayload({
    session,
    dropCounters: [],
  });

  assert.ok(
    Buffer.byteLength(JSON.stringify(bounded), "utf8") <=
      DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_REQUEST_MAX_BYTES
  );
  assert.ok((bounded.components ?? []).length < 200);
  assert.equal(bounded.componentsTruncated, true);
});

test("ISS-10717: a payload already under the cap is passed through untouched", () => {
  const session = sessionPayload();

  const bounded = boundClaudeCodeTelemetryPayload({
    session,
    dropCounters: [],
  });

  assert.equal(bounded, session);
  assert.equal(bounded.componentsTruncated, undefined);
});

function idleStoreWithOwedCounters(undelivered = true): {
  store: ClaudeCodeTelemetrySyncStore;
  marked: string[][];
} {
  const marked: string[][] = [];
  return {
    marked,
    store: {
      loadPendingSessions: () => Promise.resolve([]),
      loadDropCounters: () =>
        Promise.resolve({ counters: [DROP_COUNTER], undelivered }),
      markDropCountersDelivered: (counters) => {
        marked.push(counters.map((counter) => counter.droppedCount));
        return Promise.resolve();
      },
      recordDelivered: () => Promise.resolve(),
      recordRejection: () => Promise.resolve(1),
      recordSessionAbsent: () => Promise.resolve(1),
      recordAbandoned: () => Promise.resolve(),
    },
  };
}

test("ISS-10717: a drop counter is delivered with no session, so a loss that dirties nothing still leaves the machine", async () => {
  const { store, marked } = idleStoreWithOwedCounters();
  const sentSessions: (DesktopClaudeCodeSessionTelemetryInput | undefined)[] =
    [];
  const sentCounters: string[][] = [];
  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    sendSession: ({ session, dropCounters }) => {
      sentSessions.push(session);
      sentCounters.push(dropCounters.map((counter) => counter.droppedCount));
      return Promise.resolve({
        kind: "ack",
        ack: { accepted: true, protocolVersion: 1, dropCountersRecorded: 1 },
      });
    },
    log: () => {},
  });

  await service.syncOnce();

  assert.equal(sentSessions.length, 1);
  assert.equal(sentSessions[0], undefined);
  assert.deepEqual(sentCounters, [["7"]]);
  assert.deepEqual(marked, [["7"]]);
});

test("ISS-10717: an idle lane whose counters the cloud already holds sends nothing", async () => {
  const { store, marked } = idleStoreWithOwedCounters(false);
  let sends = 0;
  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    sendSession: () => {
      sends += 1;
      return Promise.resolve({
        kind: "ack",
        ack: { accepted: true, protocolVersion: 1 },
      });
    },
    log: () => {},
  });

  await service.syncOnce();

  assert.equal(sends, 0);
  assert.deepEqual(marked, []);
});

test("ISS-10717: a refused counters-only delivery marks nothing and is not re-posted every tick", async () => {
  const { store, marked } = idleStoreWithOwedCounters();
  let sends = 0;
  let clock = 1_000_000;
  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    now: () => clock,
    sendSession: () => {
      sends += 1;
      return Promise.resolve({ kind: "rejected", status: 400 });
    },
    log: () => {},
  });

  await service.syncOnce();
  assert.equal(sends, 1);
  assert.deepEqual(marked, [], "a refusal must not advance the watermark");

  clock += 60_000;
  await service.syncOnce();
  assert.equal(sends, 1);

  clock += 5 * 60 * 1000;
  await service.syncOnce();
  assert.equal(sends, 2);
});

test("ISS-10717: the counters that rode along with an accepted session are marked delivered by that same ack", async () => {
  const marked: string[][] = [];
  const store: ClaudeCodeTelemetrySyncStore = {
    loadPendingSessions: () =>
      Promise.resolve([
        {
          sessionId: SESSION_ID,
          session: sessionPayload(),
          observedTo: OBSERVED_TO,
          attributionDigest: ATTRIBUTION_DIGEST,
        },
      ]),
    loadDropCounters: () =>
      Promise.resolve({ counters: [DROP_COUNTER], undelivered: true }),
    markDropCountersDelivered: (counters) => {
      marked.push(counters.map((counter) => counter.droppedCount));
      return Promise.resolve();
    },
    recordDelivered: () => Promise.resolve(),
    recordRejection: () => Promise.resolve(1),
    recordSessionAbsent: () => Promise.resolve(1),
    recordAbandoned: () => Promise.resolve(),
  };
  const sentCounters: string[][] = [];
  const service = new ClaudeCodeTelemetrySyncService({
    store: () => store,
    isReady: () => true,
    getComputeTargetId: () => TARGET_ID,
    sendSession: ({ session, dropCounters }) => {
      assert.equal(session?.externalSessionId, SESSION_ID);
      sentCounters.push(dropCounters.map((counter) => counter.droppedCount));
      return Promise.resolve({
        kind: "ack",
        ack: {
          accepted: true,
          protocolVersion: 1,
          externalSessionId: SESSION_ID,
        },
      });
    },
    log: () => {},
  });

  await service.syncOnce();

  assert.deepEqual(sentCounters, [["7"]], "the counters ride with the session");
  assert.deepEqual(marked, [["7"]]);
});

test("ISS-10717: a rejected session leaves the drop counters owed", async () => {
  const marked: string[][] = [];
  const store: ClaudeCodeTelemetrySyncStore = {
    loadPendingSessions: () =>
      Promise.resolve([
        {
          sessionId: SESSION_ID,
          session: sessionPayload(),
          observedTo: OBSERVED_TO,
          attributionDigest: ATTRIBUTION_DIGEST,
        },
      ]),
    loadDropCounters: () =>
      Promise.resolve({ counters: [DROP_COUNTER], undelivered: true }),
    markDropCountersDelivered: (counters) => {
      marked.push(counters.map((counter) => counter.droppedCount));
      return Promise.resolve();
    },
    recordDelivered: () => Promise.resolve(),
    recordRejection: () => Promise.resolve(1),
    recordSessionAbsent: () => Promise.resolve(1),
    recordAbandoned: () => Promise.resolve(),
  };
  const { service } = serviceWith(store, [{ kind: "rejected", status: 400 }]);

  await service.syncOnce();

  assert.deepEqual(marked, []);
});

test("ISS-10717: a counters-only body OMITS session rather than sending null", async () => {
  const bodies: string[] = [];
  const client = createDesktopClaudeCodeTelemetryClient({
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.example.test",
    getComputeTargetId: () => TARGET_ID,
    fetch: ((_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return Promise.resolve(
        new Response(
          JSON.stringify({
            accepted: true,
            protocolVersion: 1,
            dropCountersRecorded: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    }) as unknown as typeof fetch,
  });

  const result = await client.syncSession({ dropCounters: [DROP_COUNTER] });

  assert.equal(result.kind, "ack");
  assert.equal(bodies.length, 1);
  const parsed = JSON.parse(bodies[0] ?? "{}") as Record<string, unknown>;
  assert.equal(
    "session" in parsed,
    false,
    "an absent session must be omitted, never serialized as null"
  );
  assert.equal(Array.isArray(parsed.dropCounters), true);

  await client.syncSession({
    session: sessionPayload(),
    dropCounters: [DROP_COUNTER],
  });
  const withSession = JSON.parse(bodies[1] ?? "{}") as Record<string, unknown>;
  assert.equal("session" in withSession, true);
});

test("ISS-10717: the real delegate set satisfies the store guard, so the lane is not silently dark", async () => {
  const calls: string[] = [];
  const prismaDouble = {
    read: (fn: (client: unknown) => unknown) => Promise.resolve(fn({})),
    write: (fn: (client: unknown) => unknown) => Promise.resolve(fn({})),
  } as unknown as Parameters<typeof createClaudeCodeTelemetrySyncDelegates>[0];
  const delegates = createClaudeCodeTelemetrySyncDelegates(prismaDouble);

  const store = resolveClaudeCodeTelemetrySyncStore(delegates);

  assert.notEqual(store, null);
  delegates.markClaudeCodeTelemetryDropCountersDelivered = (counters) => {
    calls.push(counters.map((counter) => counter.droppedCount).join(","));
    return Promise.resolve();
  };
  const rewired = resolveClaudeCodeTelemetrySyncStore(delegates);
  await rewired?.markDropCountersDelivered([DROP_COUNTER]);
  assert.deepEqual(calls, ["7"]);
});
