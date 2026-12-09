import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  TELEMETRY_MAX_FIELD_BYTES,
  type TelemetryEventPayload,
} from "../src/main/telemetry/telemetry-protocol.js";
import {
  type EnrichedTelemetryEvent,
  TelemetryService,
} from "../src/main/telemetry/telemetry-service.js";

function makeEvent(
  overrides: Partial<TelemetryEventPayload> = {}
): TelemetryEventPayload {
  return {
    severity: "info",
    category: "store.perf.sample",
    message: "test event",
    ...overrides,
  } as TelemetryEventPayload;
}

describe("TelemetryService.emit()", () => {
  test("calls sendTelemetry with a correctly structured event", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const event = makeEvent({
      message: "hello",
      category: "store.perf.sample",
    });
    svc.emit(event);

    assert.equal(received.length, 1);
    assert.equal(received[0].message, "hello");
    assert.equal(received[0].category, "store.perf.sample");
    assert.equal(received[0].severity, "info");
    assert.equal(received[0].schemaVersion, "1");
    assert.equal(typeof received[0].timestamp, "string");
    assert.ok(received[0].timestamp!.length > 0);
  });

  test("never throws even if sendTelemetry callback throws", () => {
    const svc = new TelemetryService({
      sendTelemetry: () => {
        throw new Error("callback error");
      },
    });

    assert.doesNotThrow(() => {
      svc.emit(makeEvent());
    });
  });

  test("never throws even when sendTelemetry callback throws (relay error simulation)", () => {
    let callbackInvoked = false;
    const svc = new TelemetryService({
      sendTelemetry: () => {
        callbackInvoked = true;
        throw new Error("relay disconnected");
      },
    });

    assert.doesNotThrow(() => {
      svc.emit(makeEvent());
    });

    assert.equal(callbackInvoked, true);
  });
});

describe("TelemetryService.setTargetId()", () => {
  test("injects computeTargetId into trace context of emitted event", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.setTargetId("target-abc-123");
    svc.emit(makeEvent({ message: "after setTargetId" }));

    assert.equal(received.length, 1);
    assert.equal(received[0].trace?.computeTargetId, "target-abc-123");
  });

  test("merges computeTargetId with existing trace fields", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.setTargetId("target-xyz");
    svc.emit(
      makeEvent({
        trace: { commandId: "cmd-1", gatewaySessionId: "gw-1" },
      })
    );

    assert.equal(received.length, 1);
    assert.equal(received[0].trace?.computeTargetId, "target-xyz");
    assert.equal(received[0].trace?.commandId, "cmd-1");
    assert.equal(received[0].trace?.gatewaySessionId, "gw-1");
  });

  test("does not inject computeTargetId before setTargetId is called", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.emit(makeEvent());

    assert.equal(received.length, 1);
    assert.equal(received[0].trace?.computeTargetId, "");
  });
});

describe("TelemetryService required trace defaults (ISS-7488)", () => {
  test("keeps commandId and operationId as strings when the caller forwards absent values", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.emit(
      makeEvent({
        trace: {
          commandId: undefined,
          operationId: undefined,
          gatewaySessionId: "gw-9",
        },
      })
    );

    assert.equal(received.length, 1);
    const trace = received[0].trace;
    assert.equal(trace?.commandId, "");
    assert.equal(trace?.operationId, "");
    assert.equal(trace?.gatewaySessionId, "gw-9");
    assert.equal(typeof trace?.commandId, "string");
    assert.equal(typeof trace?.operationId, "string");
  });

  test("falls back to the service target id when the caller forwards an absent computeTargetId", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.setTargetId("target-abc-123");
    svc.emit(makeEvent({ trace: { computeTargetId: undefined } }));

    assert.equal(received.length, 1);
    assert.equal(received[0].trace?.computeTargetId, "target-abc-123");
  });

  test("omits gatewaySessionId entirely when none is known", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.emit(makeEvent({ trace: { commandId: "cmd-1" } }));

    assert.equal(received.length, 1);
    assert.equal(
      Object.hasOwn(received[0].trace ?? {}, "gatewaySessionId"),
      false
    );
  });

  test("omits gatewaySessionId when the caller FORWARDS an absent one", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.emit(
      makeEvent({ trace: { commandId: "cmd-1", gatewaySessionId: undefined } })
    );

    assert.equal(received.length, 1);
    assert.equal(
      Object.hasOwn(received[0].trace ?? {}, "gatewaySessionId"),
      false
    );
  });

  test("a caller-supplied commandId still wins over the default", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    svc.emit(makeEvent({ trace: { commandId: "cmd-real" } }));

    assert.equal(received.length, 1);
    assert.equal(received[0].trace?.commandId, "cmd-real");
  });
});

describe("TelemetryService logTail truncation", () => {
  test("truncates logTail larger than TELEMETRY_MAX_FIELD_BYTES", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const overLimit = "x".repeat(TELEMETRY_MAX_FIELD_BYTES + 500);
    svc.emit(
      makeEvent({
        diagnostics: { logTail: overLimit },
      })
    );

    assert.equal(received.length, 1);
    const logTail = received[0].diagnostics?.logTail;
    assert.ok(logTail !== undefined, "logTail should be present");
    const byteLength = Buffer.byteLength(logTail, "utf8");
    assert.ok(
      byteLength <= TELEMETRY_MAX_FIELD_BYTES,
      `logTail byte length ${byteLength} exceeds TELEMETRY_MAX_FIELD_BYTES ${TELEMETRY_MAX_FIELD_BYTES}`
    );
  });

  test("passes through logTail smaller than TELEMETRY_MAX_FIELD_BYTES unchanged", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const shortTail = "short log line\n";
    svc.emit(
      makeEvent({
        diagnostics: { logTail: shortTail },
      })
    );

    assert.equal(received.length, 1);
    assert.equal(received[0].diagnostics?.logTail, shortTail);
  });

  test("preserves other diagnostics fields when truncating logTail", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const overLimit = "y".repeat(TELEMETRY_MAX_FIELD_BYTES + 100);
    svc.emit(
      makeEvent({
        diagnostics: {
          logTail: overLimit,
          errorStack: "Error: something\n  at fn (file.ts:1)",
          extra: { key: "value" },
        },
      })
    );

    assert.equal(received.length, 1);
    assert.equal(
      received[0].diagnostics?.errorStack,
      "Error: something\n  at fn (file.ts:1)"
    );
    assert.deepEqual(received[0].diagnostics?.extra, { key: "value" });
  });
});

describe("TelemetryService stderrTail truncation", () => {
  test("truncates stderrTail larger than TELEMETRY_MAX_FIELD_BYTES", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const overLimit = "e".repeat(TELEMETRY_MAX_FIELD_BYTES + 500);
    svc.emit(
      makeEvent({
        diagnostics: { stderrTail: overLimit },
      })
    );

    assert.equal(received.length, 1);
    const stderrTail = received[0].diagnostics?.stderrTail;
    assert.ok(stderrTail !== undefined, "stderrTail should be present");
    const byteLength = Buffer.byteLength(stderrTail, "utf8");
    assert.ok(
      byteLength <= TELEMETRY_MAX_FIELD_BYTES,
      `stderrTail byte length ${byteLength} exceeds TELEMETRY_MAX_FIELD_BYTES ${TELEMETRY_MAX_FIELD_BYTES}`
    );
  });

  test("passes through stderrTail smaller than TELEMETRY_MAX_FIELD_BYTES unchanged", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const shortTail = "short stderr line\n";
    svc.emit(
      makeEvent({
        diagnostics: { stderrTail: shortTail },
      })
    );

    assert.equal(received.length, 1);
    assert.equal(received[0].diagnostics?.stderrTail, shortTail);
  });

  test("truncates both logTail and stderrTail independently", () => {
    const received: EnrichedTelemetryEvent[] = [];
    const svc = new TelemetryService({
      sendTelemetry: (evt) => received.push(evt),
    });

    const overLog = "L".repeat(TELEMETRY_MAX_FIELD_BYTES + 200);
    const overStderr = "S".repeat(TELEMETRY_MAX_FIELD_BYTES + 300);
    svc.emit(
      makeEvent({
        diagnostics: { logTail: overLog, stderrTail: overStderr },
      })
    );

    assert.equal(received.length, 1);
    const logBytes = Buffer.byteLength(
      received[0].diagnostics!.logTail!,
      "utf8"
    );
    const stderrBytes = Buffer.byteLength(
      received[0].diagnostics!.stderrTail!,
      "utf8"
    );
    assert.ok(
      logBytes <= TELEMETRY_MAX_FIELD_BYTES,
      "logTail should be truncated"
    );
    assert.ok(
      stderrBytes <= TELEMETRY_MAX_FIELD_BYTES,
      "stderrTail should be truncated"
    );
  });
});
