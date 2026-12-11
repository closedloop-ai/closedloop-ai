import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "vitest";
import type { AgentSessionSyncBatch } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  DB_HOST_REPLY_REJECTED_CATEGORY,
  resetDbHostReplyRejectionThrottle,
} from "../src/main/telemetry/db-host-reply-rejection.js";
import type { TelemetryEventPayload } from "../src/main/telemetry/telemetry-protocol.js";
import { DbHostRejectedReplyOp } from "../src/main/telemetry/telemetry-protocol.js";
import {
  armTelemetry,
  makeAcceptingService as makeService,
  sentIds,
  settle,
} from "./agent-session-sync-service-fixture.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "resume-boundary-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
const UNACKED_ID = "unacked-1";
const TOP_UPDATED_AT = "2026-07-20T00:00:00.000Z";

beforeEach(() => {
  resetDbHostReplyRejectionThrottle();
});

type OutboxReadScript = (
  readIndex: number,
  real: () => string[] | Promise<string[]>
) => unknown;

class ScriptedOutboxSource extends FakeSyncSource {
  reads = 0;
  script: OutboxReadScript = (_readIndex, real) => real();

  override loadPendingOutboxIds(
    sourceKey: string
  ): string[] | Promise<string[]> {
    this.reads += 1;
    return this.script(this.reads, () =>
      super.loadPendingOutboxIds(sourceKey)
    ) as string[];
  }
}

function scriptedSource(onRead: number, reply: unknown): ScriptedOutboxSource {
  const source = new ScriptedOutboxSource([
    makeSyncedSession(UNACKED_ID, TOP_UPDATED_AT),
  ]);
  source.script = (readIndex, real) => (readIndex === onRead ? reply : real());
  return source;
}

function makeAcceptingService(
  source: FakeSyncSource,
  sent: AgentSessionSyncBatch[]
): AgentSessionSyncService {
  return makeService(source, sent, COMPUTE_TARGET);
}

async function seedUnackedPrefix(source: FakeSyncSource): Promise<void> {
  source.advanceSyncState(SOURCE_KEY, {
    observedTopUpdatedAt: TOP_UPDATED_AT,
    observedIdsAtTopUpdatedAt: [UNACKED_ID],
    deadLetteredIds: [],
  });
  await source.enqueueOutboxEntries(SOURCE_KEY, [
    { externalSessionId: UNACKED_ID, syncClass: "backfill" },
  ]);
}

test("resume wiring: an unreadable first reply re-arms the resume, and the un-acked row still reaches the cloud", async () => {
  const source = scriptedSource(1, null);
  await seedUnackedPrefix(source);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);
  assert.equal(source.reads, 1, "the resume read ran");
  assert.deepEqual(
    sentIds(sent),
    [],
    "nothing was sent off an unreadable read"
  );

  service.refresh();
  await settle(service);
  service.refresh();
  await settle(service);

  assert.ok(
    source.reads >= 2,
    "the identity was re-armed and the read retried"
  );
  assert.deepEqual(
    sentIds(sent),
    [UNACKED_ID],
    "the un-acked prefix reached the cloud once the peer answered a readable shape"
  );
  service.stop();
});

let restoreTelemetry: (() => void) | null = null;
afterEach(() => {
  restoreTelemetry?.();
  restoreTelemetry = null;
});

function captureTelemetry(): TelemetryEventPayload[] {
  const armed = armTelemetry();
  restoreTelemetry = armed.restore;
  return armed.events;
}

test("idle-reconcile wiring: an unreadable reply on the idle tick is COUNTED, not flattened into an empty outbox", async () => {
  const sink = captureTelemetry();
  const source = scriptedSource(2, null);
  await seedUnackedPrefix(source);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start();
  await settle(service);
  service.refresh();
  await settle(service);
  service.refresh();
  await settle(service);

  assert.deepEqual(
    sentIds(sent),
    [UNACKED_ID],
    "the healthy resume read still delivered the un-acked row"
  );
  assert.ok(source.reads >= 2, "the idle tick re-read the outbox");
  const rejected = sink
    .filter((event) => event.category === DB_HOST_REPLY_REJECTED_CATEGORY)
    .map((event) => event.diagnostics?.dbHostReplyRejected?.op);
  assert.ok(
    rejected.includes(DbHostRejectedReplyOp.LoadPendingOutboxIds),
    "the idle tick's unreadable reply reached the monitored path"
  );
  service.stop();
});

test("resume wiring: a readable first reply hydrates on the first pass (positive sibling)", async () => {
  const source = scriptedSource(0, null);
  await seedUnackedPrefix(source);
  const sent: AgentSessionSyncBatch[] = [];
  const service = makeAcceptingService(source, sent);

  service.start({ historicalBackfill: false });
  await settle(service);

  assert.equal(source.reads, 1, "one read was enough");
  assert.deepEqual(sentIds(sent), [UNACKED_ID]);
  service.stop();
});
