import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
  pumpSyncDrainTurn,
  settleSelfContinuedDrain,
} from "./agent-session-sync-service-fixtures.js";
import { deferred } from "./deferred.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

afterEach(() => {
  gatewayLog.clear();
  gatewayLog.setVerbose(false);
});

test("goal stage 3: work arrival while idle schedules a pass — the new session uploads without refresh() or a poll tick", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("existing", "2026-06-08T12:00:00.000Z"),
  ]);
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true as const });
    },
    "target-pump"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  assert.deepEqual(sent, [["existing"]], "the initial backfill drained");

  source.upsert(makeSyncedSession("arrival", "2026-06-08T12:05:00.000Z"));
  service.notifyLocalSessionActivity();
  await pumpSyncDrainTurn();
  await pumpSyncDrainTurn();
  service.stop();

  assert.deepEqual(
    sent,
    [["existing"], ["arrival"]],
    "the arrival triggered its own pass and uploaded within pumped turns"
  );
});

test("goal stage 3: N triggers during a running pass coalesce into exactly one follow-up pass", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:00:00.000Z"),
  ]);
  const ackGate = deferred<void>();
  const sent: string[][] = [];
  const service = makeServiceWithIdentity(
    source,
    async (batch) => {
      sent.push(batch.sessions.map((s) => s.externalSessionId));
      await ackGate.promise;
      return { accepted: true };
    },
    "target-coalesce"
  );

  service.start();
  await flushAgentSessionSync();
  assert.equal(sent.length, 1, "the first pass is in flight at the send");
  const cursorReadsBeforeTriggers = source.listUpdatedCursorCalls.length;

  for (let i = 0; i < 5; i += 1) {
    service.notifyLocalSessionActivity();
  }

  ackGate.resolve();
  await settleSelfContinuedDrain(service);
  await pumpSyncDrainTurn();
  await pumpSyncDrainTurn();
  service.stop();

  const followUpCursorReads =
    source.listUpdatedCursorCalls.length - cursorReadsBeforeTriggers;
  assert.equal(
    followUpCursorReads,
    1,
    "five mid-pass triggers must fold into exactly one follow-up pass (one incremental cursor read)"
  );
  assert.deepEqual(sent, [["s1"]], "no duplicate upload was produced");
});

test("goal stage 3: the pass-lifecycle trace lands on gatewayLog attributed to its trigger", async () => {
  gatewayLog.setVerbose(true);
  const source = new FakeSyncSource([
    makeSyncedSession("traced", "2026-06-08T12:00:00.000Z"),
  ]);
  const service = makeServiceWithIdentity(
    source,
    () => Promise.resolve({ accepted: true as const }),
    "target-trace"
  );

  service.start();
  await settleSelfContinuedDrain(service);
  service.notifyLocalSessionActivity();
  await pumpSyncDrainTurn();
  service.stop();

  const traceLines = gatewayLog
    .getEntries()
    .filter((entry) => entry.message.startsWith("pass trace:"))
    .map((entry) => entry.message);
  assert.ok(
    traceLines.some((line) => line.includes("outcome=sent")),
    `a productive pass emits a trace line; saw ${JSON.stringify(traceLines)}`
  );
  assert.ok(
    traceLines.some((line) => line.includes("trigger=work-arrival")),
    `the work-arrival trigger is attributed; saw ${JSON.stringify(traceLines)}`
  );
  for (const line of traceLines) {
    assert.match(
      line,
      TRACE_LINE_SHAPE,
      "every trace line carries the fired→admitted→started→completed path"
    );
  }
});

const TRACE_LINE_SHAPE =
  /^pass trace: trigger=[a-z-]+ fired→admitted=\d+ms admitted→started=(\d+ms|n\/a) started→completed=\d+ms outcome=[a-z]+$/;
