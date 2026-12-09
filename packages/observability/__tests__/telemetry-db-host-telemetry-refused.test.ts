import { describe, expect, it } from "vitest";
import { DbHostTelemetryRefusalReason } from "../telemetry/db-host-telemetry-refusal-reason";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const VALID_REFUSAL = {
  reason: DbHostTelemetryRefusalReason.InvalidSeverity,
} as const;

function eventWith(dbHostTelemetryRefused: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.DbHostTelemetryRefused,
    severity: "error",
    timestamp: "2026-08-20T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { dbHostTelemetryRefused },
  };
}

function parsedRefusal(dbHostTelemetryRefused: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(dbHostTelemetryRefused)
  );
  return parsed.success
    ? parsed.data.diagnostics?.dbHostTelemetryRefused
    : undefined;
}

describe("dbHostTelemetryRefused wire schema (ISS-7201)", () => {
  it("carries the category, severity and reason through validation", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(VALID_REFUSAL)
    );
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("desktop.db_host.telemetry_refused");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.dbHostTelemetryRefused).toEqual(VALID_REFUSAL);
  });

  it("accepts every reason this schema declares", () => {
    for (const reason of Object.values(DbHostTelemetryRefusalReason)) {
      expect(parsedRefusal({ reason })).toEqual({ reason });
    }
  });

  it("rejects a reason this schema does not mirror", () => {
    expect(parsedRefusal({ reason: "missing_sevrity" })).toBeUndefined();
  });

  it("strips a field the schema does not mirror", () => {
    const result = parsedRefusal({
      ...VALID_REFUSAL,
      refusedMessage: "transcript text that must not travel",
      refusedCategory: "/Users/someone/.claude/projects/x",
    });
    expect(result).toEqual(VALID_REFUSAL);
    expect(result).not.toHaveProperty("refusedMessage");
    expect(result).not.toHaveProperty("refusedCategory");
  });

  it("keeps the event valid when the family is absent", () => {
    const parsed = desktopTelemetryEventSchema.safeParse({
      ...eventWith(VALID_REFUSAL),
      diagnostics: {},
    });
    expect(parsed.success).toBe(true);
    expect(
      parsed.success ? parsed.data.diagnostics?.dbHostTelemetryRefused : "unset"
    ).toBeUndefined();
  });
});

describe("dbHostTelemetryRefused through sanitizeDesktopTelemetryDiagnostics (ISS-7201)", () => {
  it("survives alongside a sibling field that IS scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      dbHostTelemetryRefused: { ...VALID_REFUSAL },
      logTail: "password=hunter2\nstill here",
    });
    expect(sanitized?.dbHostTelemetryRefused).toEqual(VALID_REFUSAL);
    expect(sanitized?.logTail).not.toContain("hunter2");
  });
});
