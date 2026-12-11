import assert from "node:assert/strict";
import { test } from "vitest";
import { classifyTelemetryEventPayloadRefusal } from "../src/main/telemetry/telemetry-event-payload.js";
import { DbHostTelemetryRefusalReason } from "../src/main/telemetry/telemetry-protocol.js";

const MISTYPED_DIAGNOSTICS = { logTail: {} };

const MISTYPED_DIAGNOSTICS_NUMERIC = { exitCode: "1" };

const ROUTING_FAULTS: {
  label: string;
  event: Record<string, unknown>;
  reason: DbHostTelemetryRefusalReason;
}[] = [
  {
    label: "unrecognised severity",
    event: { severity: "critical", category: "db-host", message: "m" },
    reason: DbHostTelemetryRefusalReason.InvalidSeverity,
  },
  {
    label: "empty category",
    event: { severity: "error", category: "", message: "m" },
    reason: DbHostTelemetryRefusalReason.MissingCategory,
  },
  {
    label: "non-string message",
    event: { severity: "error", category: "db-host", message: 42 },
    reason: DbHostTelemetryRefusalReason.MissingMessage,
  },
];

const ROUTABLE_EVENT = {
  severity: "error",
  category: "db-host",
  message: "m",
};

test("each half of the compound fixtures is independently a real fault", () => {
  for (const { label, event, reason } of ROUTING_FAULTS) {
    assert.equal(
      classifyTelemetryEventPayloadRefusal(event),
      reason,
      `${label} alone must be refused as ${reason}`
    );
  }

  for (const diagnostics of [
    MISTYPED_DIAGNOSTICS,
    MISTYPED_DIAGNOSTICS_NUMERIC,
  ]) {
    assert.equal(
      classifyTelemetryEventPayloadRefusal({ ...ROUTABLE_EVENT, diagnostics }),
      DbHostTelemetryRefusalReason.UnknownShape,
      `${JSON.stringify(diagnostics)} alone must be refused as unknown_shape`
    );
  }

  assert.equal(classifyTelemetryEventPayloadRefusal(ROUTABLE_EVENT), undefined);
});

test("a routing fault outranks a mistyped diagnostics field in the same event", () => {
  for (const diagnostics of [
    MISTYPED_DIAGNOSTICS,
    MISTYPED_DIAGNOSTICS_NUMERIC,
  ]) {
    for (const { label, event, reason } of ROUTING_FAULTS) {
      assert.equal(
        classifyTelemetryEventPayloadRefusal({ ...event, diagnostics }),
        reason,
        `${label} + ${JSON.stringify(diagnostics)} must report ${reason}, not unknown_shape`
      );
    }
  }
});

test("the first routing fault wins when several are present at once", () => {
  assert.equal(
    classifyTelemetryEventPayloadRefusal({
      severity: "critical",
      category: "",
      message: 42,
      diagnostics: MISTYPED_DIAGNOSTICS,
    }),
    DbHostTelemetryRefusalReason.InvalidSeverity
  );

  assert.equal(
    classifyTelemetryEventPayloadRefusal({
      severity: "error",
      category: "",
      message: 42,
      diagnostics: MISTYPED_DIAGNOSTICS,
    }),
    DbHostTelemetryRefusalReason.MissingCategory
  );

  assert.equal(
    classifyTelemetryEventPayloadRefusal({
      severity: "error",
      category: "db-host",
      message: 42,
      diagnostics: MISTYPED_DIAGNOSTICS,
    }),
    DbHostTelemetryRefusalReason.MissingMessage
  );
});

test("a non-object is refused before any field is inspected", () => {
  for (const value of [undefined, null, "a string", 7]) {
    assert.equal(
      classifyTelemetryEventPayloadRefusal(value),
      DbHostTelemetryRefusalReason.NotAnObject,
      String(value)
    );
  }
});
