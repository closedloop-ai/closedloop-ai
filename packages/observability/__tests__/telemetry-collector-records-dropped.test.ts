import { describe, expect, it } from "vitest";
import { CollectorRecordsDroppedReason } from "../telemetry/collector-records-dropped-reason";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const VALID_DROP = {
  reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
  count: 2,
} as const;

function eventWith(collectorRecordsDropped: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.CollectorRecordsDropped,
    severity: "error",
    timestamp: "2026-08-17T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { collectorRecordsDropped },
  };
}

function parsedDrop(collectorRecordsDropped: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(collectorRecordsDropped)
  );
  return parsed.success
    ? parsed.data.diagnostics?.collectorRecordsDropped
    : undefined;
}

describe("collectorRecordsDropped wire schema (ISS-6417)", () => {
  it("carries the category, severity, reason and count through validation", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(eventWith(VALID_DROP));
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("collector.records_dropped");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.collectorRecordsDropped).toEqual(VALID_DROP);
  });

  it("rejects a zero count", () => {
    expect(parsedDrop({ ...VALID_DROP, count: 0 })).toBeUndefined();
  });

  it("folds a reason this schema does not mirror, keeping the event", () => {
    expect(parsedDrop({ ...VALID_DROP, reason: "unreadable_stamp" })).toEqual({
      reason: CollectorRecordsDroppedReason.Unknown,
      count: VALID_DROP.count,
    });
  });

  it("strips a field the schema does not mirror", () => {
    const result = parsedDrop({
      ...VALID_DROP,
      transcriptPath: "/Users/someone/.claude/projects/x/subagents/a.jsonl",
    });
    expect(result).toEqual(VALID_DROP);
    expect(result).not.toHaveProperty("transcriptPath");
  });

  it("keeps the event valid when the family is absent", () => {
    const parsed = desktopTelemetryEventSchema.safeParse({
      ...eventWith(VALID_DROP),
      diagnostics: {},
    });
    expect(parsed.success).toBe(true);
    expect(
      parsed.success
        ? parsed.data.diagnostics?.collectorRecordsDropped
        : "unset"
    ).toBeUndefined();
  });
});

describe("collectorRecordsDropped through sanitizeDesktopTelemetryDiagnostics (ISS-6417)", () => {
  it("survives alongside a sibling field that IS scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      collectorRecordsDropped: { ...VALID_DROP },
      logTail: "password=hunter2\nstill here",
    });
    expect(sanitized?.collectorRecordsDropped).toEqual(VALID_DROP);
    expect(sanitized?.logTail).not.toContain("hunter2");
  });
});
