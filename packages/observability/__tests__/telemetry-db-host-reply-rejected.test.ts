import { describe, expect, it } from "vitest";
import { DbHostRejectedReplyOp } from "../telemetry/db-host-reply-rejection-reason";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const VALID_REJECTION = {
  op: DbHostRejectedReplyOp.FindExistingSessionIds,
} as const;

function eventWith(dbHostReplyRejected: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.DbHostReplyRejected,
    severity: "error",
    timestamp: "2026-08-26T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { dbHostReplyRejected },
  };
}

const NEVER_A_REAL_OP = "sync_source.an_op_this_build_has_never_heard_of";

function parsedRejection(dbHostReplyRejected: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(dbHostReplyRejected)
  );
  return parsed.success
    ? parsed.data.diagnostics?.dbHostReplyRejected
    : undefined;
}

describe("dbHostReplyRejected wire schema (ISS-8115)", () => {
  it("keeps the legacy retry-state op spelling as an alias", () => {
    expect(DbHostRejectedReplyOp.LoadPendingOutboxRetryState).toBe(
      DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState
    );
  });

  it("carries the category, severity and op through validation", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(VALID_REJECTION)
    );
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("desktop.db_host.reply_rejected");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.dbHostReplyRejected).toEqual(VALID_REJECTION);
  });

  it("accepts every op this schema declares", () => {
    for (const op of Object.values(DbHostRejectedReplyOp)) {
      expect(parsedRejection({ op })).toEqual({ op });
    }
  });

  it("rejects an op this schema does not mirror", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith({ op: NEVER_A_REAL_OP })
    );
    expect(parsed.success).toBe(false);
    const issuePaths = parsed.success
      ? []
      : parsed.error.issues.map((issue) => issue.path.join("."));
    expect(issuePaths).toContain("diagnostics.dbHostReplyRejected.op");
  });

  it("never becomes a real op — the rejection sentinel stays impossible", () => {
    expect(Object.values(DbHostRejectedReplyOp)).not.toContain(NEVER_A_REAL_OP);
  });

  it("strips a field the schema does not mirror", () => {
    const result = parsedRejection({
      ...VALID_REJECTION,
      rejectedValue: ["session-id-that-must-not-travel"],
      replyPreview: "/Users/someone/.claude/projects/x",
    });
    expect(result).toEqual(VALID_REJECTION);
    expect(result).not.toHaveProperty("rejectedValue");
    expect(result).not.toHaveProperty("replyPreview");
  });

  it("keeps the event valid when the family is absent", () => {
    const parsed = desktopTelemetryEventSchema.safeParse({
      ...eventWith(VALID_REJECTION),
      diagnostics: {},
    });
    expect(parsed.success).toBe(true);
    expect(
      parsed.success ? parsed.data.diagnostics?.dbHostReplyRejected : "unset"
    ).toBeUndefined();
  });
});

describe("dbHostReplyRejected through sanitizeDesktopTelemetryDiagnostics (ISS-8115)", () => {
  it("survives alongside a sibling field that IS scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      dbHostReplyRejected: { ...VALID_REJECTION },
      logTail: "password=hunter2\nstill here",
    });
    expect(sanitized?.dbHostReplyRejected).toEqual(VALID_REJECTION);
    expect(sanitized?.logTail).not.toContain("hunter2");
  });
});
