import { describe, expect, it } from "vitest";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { HarnessResultEnvelopeDropReason } from "../telemetry/harness-result-envelope-drop-reason";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const VALID_DROP = {
  reason: HarnessResultEnvelopeDropReason.CorruptPersistedRow,
  count: 3,
} as const;

function eventWith(harnessResultEnvelopesDropped: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.HarnessResultEnvelopesDropped,
    severity: "error",
    timestamp: "2026-08-20T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { harnessResultEnvelopesDropped },
  };
}

function parsedDrop(harnessResultEnvelopesDropped: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(harnessResultEnvelopesDropped)
  );
  return parsed.success
    ? parsed.data.diagnostics?.harnessResultEnvelopesDropped
    : undefined;
}

describe("harnessResultEnvelopesDropped wire schema (ISS-7332)", () => {
  it("carries the category, severity, reason and count through validation", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(eventWith(VALID_DROP));
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("cost.harness_result_envelopes_dropped");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.harnessResultEnvelopesDropped).toEqual(
      VALID_DROP
    );
  });

  it("rejects a zero count", () => {
    expect(parsedDrop({ ...VALID_DROP, count: 0 })).toBeUndefined();
  });

  it("rejects a reason this schema does not mirror", () => {
    expect(
      parsedDrop({ ...VALID_DROP, reason: "a_reason_from_the_future" })
    ).toBeUndefined();
  });

  it("survives the sanitizer beside a field being scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      harnessResultEnvelopesDropped: { ...VALID_DROP },
      logTail: "sk_live_0123456789abcdef should not reach a log sink",
    });

    expect(sanitized?.harnessResultEnvelopesDropped).toEqual(VALID_DROP);
  });
});
