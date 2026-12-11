import assert from "node:assert/strict";
import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { test } from "vitest";
import {
  MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS,
  TRANSPORT_TIMEOUT_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { AgentSessionSyncTransportError } from "../src/main/agent-sync/agent-session-sync-service-helpers.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import {
  type DesktopSyncBatchEventInput,
  DesktopSyncBatchOutcome,
} from "../src/main/telemetry/app-otel-runtime.js";
import {
  flushAgentSessionSync,
  PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS,
  runWithMockedNow,
} from "./agent-session-sync-service-fixtures.js";
import { type Deferred, deferred } from "./deferred.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const SESSION_UPDATED_AT = "2026-06-08T12:00:00.000Z";

const ATTEMPTS_BEFORE_THRESHOLD = MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS - 1;

type SendGate = {
  entered: Promise<void>;
  release: () => void;
};

type Harness = {
  service: AgentSessionSyncService;
  sync: DesktopSyncBatchEventInput[];
  setReason: (reason: DesktopAgentSessionsAckReason) => void;
  setHttpReady: (ready: boolean) => void;
  throwOnNextSend: (error: unknown) => void;
  armSendGate: () => SendGate;
};

function makeHarness(sessionId: string): Harness {
  const source = new FakeSyncSource([
    makeSyncedSession(sessionId, SESSION_UPDATED_AT),
  ]);
  const sync: DesktopSyncBatchEventInput[] = [];
  let reason: DesktopAgentSessionsAckReason =
    DesktopAgentSessionsAckReason.TransportTimeout;
  let httpReady = true;
  let heldSend: { entered: Deferred<void>; released: Deferred<void> } | null =
    null;
  let throwNext: unknown = null;
  const service = new AgentSessionSyncService({
    isHttpReady: () => httpReady,
    getSource: () => source,
    sendBatch: async () => {
      const held = heldSend;
      if (held) {
        heldSend = null;
        held.entered.resolve();
        await held.released.promise;
      }
      if (throwNext) {
        const toThrow = throwNext;
        throwNext = null;
        throw toThrow;
      }
      return { accepted: false, reason };
    },
    onSyncBatchTelemetry: (event) => {
      sync.push(event);
    },
  });
  return {
    service,
    sync,
    setReason: (next) => {
      reason = next;
    },
    setHttpReady: (ready) => {
      httpReady = ready;
    },
    throwOnNextSend: (error) => {
      throwNext = error;
    },
    armSendGate: () => {
      const entered = deferred();
      const released = deferred();
      heldSend = { entered, released };
      return { entered: entered.promise, release: () => released.resolve() };
    },
  };
}

async function attemptAgain(
  service: AgentSessionSyncService,
  advance: (ms: number) => void
): Promise<void> {
  advance(TRANSPORT_TIMEOUT_BACKOFF_MS + 1);
  service.refresh();
  await flushAgentSessionSync();
}

function deadLetterCount(events: DesktopSyncBatchEventInput[]): number {
  return events.filter(
    (event) => event.outcome === DesktopSyncBatchOutcome.DeadLetter
  ).length;
}

test("ISS-5088: client-side aborts do not dead-letter at the server-408 budget", async () => {
  const { service, sync } = makeHarness("aborting-session");
  const rounds = MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS - 1;

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < rounds; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(sync.length, rounds);
  assert.equal(
    deadLetterCount(sync),
    0,
    "a run of client aborts inside the transport-timeout budget must not dead-letter"
  );
  for (const event of sync) {
    assert.equal(event.outcome, DesktopSyncBatchOutcome.Failure);
    assert.equal(
      event.reason,
      DesktopAgentSessionsAckReason.TransportTimeout,
      "the transport-health event names the lane-wide cause, not ack_timeout"
    );
  }
});

test("ISS-5088: transport_timeout still reaches a terminal path on a lane that never drops", async () => {
  const { service, sync } = makeHarness("persistently-aborting-session");

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(sync.length, MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS);
  assert.deepEqual(
    sync.map((event) => event.outcome),
    [
      ...Array.from(
        { length: MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS - 1 },
        () => DesktopSyncBatchOutcome.Failure
      ),
      DesktopSyncBatchOutcome.DeadLetter,
    ]
  );
});

test("ISS-5088: a transport_unavailable ack refunds the accumulated abort budget", async () => {
  const { service, sync, setReason } = makeHarness("refunded-session");

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < ATTEMPTS_BEFORE_THRESHOLD; i += 1) {
      await attemptAgain(service, advance);
    }
    assert.equal(
      deadLetterCount(sync),
      0,
      "precondition: the budget is spent but not yet exhausted"
    );

    setReason(DesktopAgentSessionsAckReason.TransportUnavailable);
    await attemptAgain(service, advance);

    setReason(DesktopAgentSessionsAckReason.TransportTimeout);
    for (let i = 0; i < ATTEMPTS_BEFORE_THRESHOLD; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(
    deadLetterCount(sync),
    0,
    "connectivity loss refunds the abort budget, so no session is dead-lettered"
  );
});

test("ISS-5088: losing HTTP readiness refunds the accumulated abort budget", async () => {
  const { service, sync, setHttpReady } = makeHarness("readiness-loss-session");

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();
    for (let i = 1; i < ATTEMPTS_BEFORE_THRESHOLD; i += 1) {
      await attemptAgain(service, advance);
    }
    assert.equal(deadLetterCount(sync), 0, "precondition: not yet exhausted");

    setHttpReady(false);
    service.refresh();
    await flushAgentSessionSync();

    setHttpReady(true);
    for (let i = 0; i < ATTEMPTS_BEFORE_THRESHOLD; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(
    deadLetterCount(sync),
    0,
    "readiness loss refunds the abort budget, so no session is dead-lettered"
  );
});

test("ISS-5088: aborts that land AFTER the loss is observed still do not dead-letter", async () => {
  const { service, sync, setHttpReady, armSendGate } =
    makeHarness("late-abort-session");

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();

    const gate = armSendGate();
    advance(TRANSPORT_TIMEOUT_BACKOFF_MS + 1);
    service.refresh();
    await gate.entered;
    setHttpReady(false);
    service.refresh();
    await flushAgentSessionSync();
    setHttpReady(true);
    gate.release();
    await flushAgentSessionSync();

    for (let i = 0; i < ATTEMPTS_BEFORE_THRESHOLD; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(
    deadLetterCount(sync),
    0,
    "an abort resolved after the loss was observed must not spend the budget"
  );
});

test("ISS-5088: a thrown transport error also suppresses the abort budget", async () => {
  const { service, sync, throwOnNextSend } = makeHarness(
    "thrown-then-aborting"
  );
  let eventsBeforeAborts = 0;

  await runWithMockedNow(async ({ advance }) => {
    service.start();
    await flushAgentSessionSync();

    throwOnNextSend(
      new AgentSessionSyncTransportError("fetch failed", {
        cause: new TypeError("fetch failed"),
      })
    );
    await attemptAgain(service, advance);
    advance(PAST_ANY_LANE_ENVIRONMENTAL_RUNG_MS);
    eventsBeforeAborts = sync.length;

    for (let i = 0; i < MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS; i += 1) {
      await attemptAgain(service, advance);
    }
  });
  service.stop();

  assert.equal(
    deadLetterCount(sync),
    0,
    "a thrown send records the connectivity loss, so the aborts after it defer with budgets intact"
  );
  assert.equal(
    sync
      .slice(eventsBeforeAborts)
      .filter((event) => event.reason === SyncReason.TransportTimeout).length,
    MAX_CONSECUTIVE_TRANSPORT_TIMEOUTS,
    "every abort after the throw was actually attempted"
  );
});
