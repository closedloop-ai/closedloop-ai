import { describe, expect, it } from "vitest";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const VALID_DB_HOST_EXIT = {
  exitCode: 11,
  crashesInWindow: 3,
  backoffMs: 4000,
  rejectedOps: 7,
  restartAlreadyInFlight: true,
} as const;

function eventWith(dbHostExit: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.DbHostExitedUnexpectedly,
    severity: "error",
    timestamp: "2026-08-07T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { dbHostExit },
  };
}

function parsedDbHostExit(dbHostExit: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(eventWith(dbHostExit));
  return parsed.success ? parsed.data.diagnostics?.dbHostExit : undefined;
}

describe("dbHostExit diagnostics wire schema (ISS-5715)", () => {
  it("carries the category and every counter through validation", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(VALID_DB_HOST_EXIT)
    );
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("desktop.db_host.exited_unexpectedly");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.dbHostExit).toEqual(VALID_DB_HOST_EXIT);
  });

  it("carries the ISS-8776 restartAttempts counter through validation", () => {
    const parsed = parsedDbHostExit({
      ...VALID_DB_HOST_EXIT,
      restartAttempts: 8,
    });
    expect(parsed).toEqual({ ...VALID_DB_HOST_EXIT, restartAttempts: 8 });
  });

  it("still validates when restartAttempts is absent (older desktop builds)", () => {
    expect(parsedDbHostExit(VALID_DB_HOST_EXIT)).toEqual(VALID_DB_HOST_EXIT);
  });

  it("accepts a null exitCode", () => {
    expect(parsedDbHostExit({ ...VALID_DB_HOST_EXIT, exitCode: null })).toEqual(
      {
        ...VALID_DB_HOST_EXIT,
        exitCode: null,
      }
    );
  });

  it("accepts a zero blast radius", () => {
    expect(
      parsedDbHostExit({
        ...VALID_DB_HOST_EXIT,
        rejectedOps: 0,
        crashesInWindow: 0,
        backoffMs: 0,
      })
    ).toEqual({
      ...VALID_DB_HOST_EXIT,
      rejectedOps: 0,
      crashesInWindow: 0,
      backoffMs: 0,
    });
  });

  it("strips a counter the schema does not mirror", () => {
    const result = parsedDbHostExit({
      ...VALID_DB_HOST_EXIT,
      unmirroredCounter: 42,
    });
    expect(result).toEqual(VALID_DB_HOST_EXIT);
    expect(result).not.toHaveProperty("unmirroredCounter");
  });

  it.each([
    ["a missing required counter", { exitCode: 0, crashesInWindow: 1 }],
    ["a negative rejectedOps", { ...VALID_DB_HOST_EXIT, rejectedOps: -1 }],
    ["a fractional backoff", { ...VALID_DB_HOST_EXIT, backoffMs: 1000.5 }],
    [
      "a non-boolean restartAlreadyInFlight",
      { ...VALID_DB_HOST_EXIT, restartAlreadyInFlight: "true" },
    ],
    ["a stringified exit code", { ...VALID_DB_HOST_EXIT, exitCode: "11" }],
  ])("rejects %s", (_label, dbHostExit) => {
    expect(
      desktopTelemetryEventSchema.safeParse(eventWith(dbHostExit)).success
    ).toBe(false);
  });

  it("keeps the event valid when dbHostExit is absent", () => {
    const parsed = desktopTelemetryEventSchema.safeParse({
      ...eventWith(VALID_DB_HOST_EXIT),
      diagnostics: {},
    });
    expect(parsed.success).toBe(true);
    expect(
      parsed.success ? parsed.data.diagnostics?.dbHostExit : "unset"
    ).toBeUndefined();
  });
});

describe("dbHostExit through sanitizeDesktopTelemetryDiagnostics (ISS-5715)", () => {
  it("passes the counters through unchanged", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      dbHostExit: { ...VALID_DB_HOST_EXIT },
    });
    expect(sanitized?.dbHostExit).toEqual(VALID_DB_HOST_EXIT);
  });

  it("survives alongside a sibling field that IS scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      dbHostExit: { ...VALID_DB_HOST_EXIT },
      logTail: "password=hunter2\nstill here",
    });
    expect(sanitized?.dbHostExit).toEqual(VALID_DB_HOST_EXIT);
    expect(sanitized?.logTail).not.toContain("hunter2");
  });

  it("does not mutate the caller's diagnostics object", () => {
    const input = { dbHostExit: { ...VALID_DB_HOST_EXIT } };
    sanitizeDesktopTelemetryDiagnostics(input);
    expect(input.dbHostExit).toEqual(VALID_DB_HOST_EXIT);
  });

  it("round-trips the validated event through the sanitizer", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(VALID_DB_HOST_EXIT)
    );
    const sanitized = parsed.success
      ? sanitizeDesktopTelemetryDiagnostics(parsed.data.diagnostics)
      : undefined;
    expect(sanitized?.dbHostExit).toEqual(VALID_DB_HOST_EXIT);
  });
});
