import assert from "node:assert/strict";
import { test } from "vitest";
import { clearOutboxOnAck } from "../src/main/agent-sync/agent-session-outbox-writers.js";
import type { OutboxClearResult } from "../src/main/agent-sync/outbox-clear-result.js";
import {
  OutboxClearCountKind,
  readClearedRowCount,
} from "../src/main/agent-sync/outbox-clear-result.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { MALFORMED_OUTBOX_CLEAR_COUNT_CATEGORY as MALFORMED_CATEGORY } from "../src/main/telemetry/sync-outbox-clear-count-telemetry.js";
import { setTelemetryDeliverable } from "../src/main/telemetry/telemetry-delivery-readiness.js";
import { FakeSyncSource } from "./fake-sync-source.js";

const SOURCE_KEY = "agent_sessions:target-iss-8179";

const MALFORMED_REPLIES: ReadonlyArray<readonly [string, unknown]> = [
  ["a string where a number belongs", { deletedRowCount: "2" }],
  ["a negative row count", { deletedRowCount: -1 }],
  ["a NaN", { deletedRowCount: Number.NaN }],
  ["an infinity", { deletedRowCount: Number.POSITIVE_INFINITY }],
  ["a fractional count", { deletedRowCount: 1.5 }],
  ["an integer past the safe range", { deletedRowCount: 2 ** 64 }],
  [
    "the first integer a JS number can no longer name exactly",
    { deletedRowCount: Number.MAX_SAFE_INTEGER + 1 },
  ],
  ["an explicit null", { deletedRowCount: null }],
  [
    "the field present and explicitly undefined",
    { deletedRowCount: undefined },
  ],
];

const ABSENT_REPLIES: ReadonlyArray<readonly [string, unknown]> = [
  ["the pre-ISS-7957 reply", undefined],
  ["a null reply", null],
  ["an object without the field", {}],
  ["a non-object reply", "2"],
  ["a bare number reply", 2],
  ["an array reply", []],
];

class ScriptedClearSource extends FakeSyncSource {
  private readonly reply: unknown;

  constructor(reply: unknown) {
    super([]);
    this.reply = reply;
  }

  override async clearOutboxEntries(
    sourceKey: string,
    ids: string[]
  ): Promise<OutboxClearResult | undefined> {
    await super.clearOutboxEntries(sourceKey, ids);
    return this.reply as OutboxClearResult;
  }
}

test("ISS-8179: the boundary names MALFORMED for a reply that carries an unbelievable count", () => {
  for (const [label, reply] of MALFORMED_REPLIES) {
    assert.equal(
      readClearedRowCount(reply).kind,
      OutboxClearCountKind.Malformed,
      `${label} is a present-but-unbelievable count and must not read as an older peer`
    );
  }
});

test("ISS-8179: the boundary names ABSENT for a reply that carries no count at all", () => {
  for (const [label, reply] of ABSENT_REPLIES) {
    assert.equal(
      readClearedRowCount(reply).kind,
      OutboxClearCountKind.Absent,
      `${label} is version skew and must degrade silently`
    );
  }
});

test("ISS-8179: the boundary still names MEASURED for a believable count", () => {
  for (const count of [0, 1, Number.MAX_SAFE_INTEGER]) {
    const reading = readClearedRowCount({ deletedRowCount: count });
    assert.equal(
      reading.kind,
      OutboxClearCountKind.Measured,
      `${count} is a believable row count`
    );
    assert.equal(
      reading.kind === OutboxClearCountKind.Measured
        ? reading.deletedRowCount
        : undefined,
      count,
      "and the number it carries is the one the delegate reported"
    );
  }
});

test("ISS-8179: a malformed clear reply reaches the monitored diagnostic", async () => {
  for (const [label, reply] of MALFORMED_REPLIES) {
    const events = await captureTelemetry(async () => {
      const verdict = await clearOutboxOnAck(
        { sourceKey: SOURCE_KEY, source: new ScriptedClearSource(reply) },
        ["s1", "s2"]
      );
      assert.equal(
        verdict.cleared,
        true,
        `${label}: the delete COMMITTED, so the ack must still be reported cleared`
      );
      assert.ok(
        !Object.hasOwn(verdict, "deletedRowCount"),
        `${label}: the count is still omitted rather than fabricated`
      );
    });
    assert.deepEqual(
      events.map((event) => event.category),
      [MALFORMED_CATEGORY],
      `${label}: must raise exactly one monitored diagnostic`
    );
    assert.equal(
      events[0]?.severity,
      "error",
      `${label}: reported at error severity, the field a monitor queries`
    );
  }
});

test("ISS-8179: a version-skewed clear reply raises no diagnostic at all", async () => {
  for (const [label, reply] of ABSENT_REPLIES) {
    const events = await captureTelemetry(async () => {
      const verdict = await clearOutboxOnAck(
        { sourceKey: SOURCE_KEY, source: new ScriptedClearSource(reply) },
        ["s1", "s2"]
      );
      assert.equal(verdict.cleared, true, `${label}: the ack still proceeds`);
      assert.ok(
        !Object.hasOwn(verdict, "deletedRowCount"),
        `${label}: and reports no count, exactly as before`
      );
    });
    assert.deepEqual(
      events,
      [],
      `${label}: an older peer must not raise an alert`
    );
  }
});

test("ISS-8179: a believable clear reply reports its count and raises nothing", async () => {
  const source = new FakeSyncSource([]);
  source.seedOutbox(SOURCE_KEY, "s1");
  source.seedOutbox(SOURCE_KEY, "s2");
  let verdict: Awaited<ReturnType<typeof clearOutboxOnAck>> | undefined;
  const events = await captureTelemetry(async () => {
    verdict = await clearOutboxOnAck({ sourceKey: SOURCE_KEY, source }, [
      "s1",
      "s2",
    ]);
  });
  assert.equal(verdict?.deletedRowCount, 2, "the measured count still travels");
  assert.deepEqual(events, [], "and a healthy clear raises no diagnostic");
});

test("ISS-8179: the diagnostic latches to one report per process", async () => {
  const events = await captureTelemetry(async () => {
    for (const _attempt of [1, 2]) {
      await clearOutboxOnAck(
        {
          sourceKey: SOURCE_KEY,
          source: new ScriptedClearSource({ deletedRowCount: "2" }),
        },
        ["s1"]
      );
    }
  }, true);
  assert.deepEqual(
    events.map((event) => event.category),
    [MALFORMED_CATEGORY],
    "two malformed clears in one process must raise one alert, not two"
  );
});

async function captureTelemetry(
  body: () => Promise<void>,
  deliverable = false
): Promise<Array<{ category: string; severity: string }>> {
  const events: Array<{ category: string; severity: string }> = [];
  Observability.init({
    telemetrySend: (event) =>
      events.push({ category: event.category, severity: event.severity }),
  });
  setTelemetryDeliverable(() => deliverable);
  try {
    await body();
  } finally {
    setTelemetryDeliverable(null);
    Observability.initNoOp();
  }
  return events;
}
