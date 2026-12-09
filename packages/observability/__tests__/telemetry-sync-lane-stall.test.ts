import { SyncLane } from "@closedloop-ai/telemetry-contract/sync";
import { describe, expect, it } from "vitest";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const PRODUCER_LANES = [
  "session_metadata",
  "invocation_parts",
  "transcript_archive",
  "component_inventory",
  "trace_comments",
] as const;

const PRODUCER_KINDS = [
  "cursor_frozen",
  "no_progress",
  "gate_shut_with_backlog",
  "resume_read_failed",
] as const;

const PRODUCER_DEAD_LETTERED_BASES = [
  "queue_status_count",
  "abandoned_id_ledger",
  "no_dead_letter_state",
  "unmeasured",
] as const;

const SENTINEL_UNKNOWN = "unknown";

const VALID_STALL = {
  lane: "session_metadata",
  kind: "no_progress",
  workCompletedSincePrevious: 0,
  deadLetteredCount: 62,
  durableCursorAgeMs: 7_000_000,
  itemsRemaining: 2928,
  itemsRemainingIsLowerBound: false,
} as const;

function eventWith(syncLaneStall: unknown) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.SyncDurableCursorStalled,
    severity: "error",
    timestamp: "2026-08-23T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "target-1",
    },
    diagnostics: { syncLaneStall },
  };
}

function parsedStall(syncLaneStall: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith(syncLaneStall)
  );
  return parsed.success ? parsed.data.diagnostics?.syncLaneStall : undefined;
}

function eventAccepts(syncLaneStall: unknown): boolean {
  return desktopTelemetryEventSchema.safeParse(eventWith(syncLaneStall))
    .success;
}

type ParsedSyncLaneStall = NonNullable<ReturnType<typeof parsedStall>>;

type StallCounts = {
  [K in keyof ParsedSyncLaneStall as NonNullable<
    ParsedSyncLaneStall[K]
  > extends number
    ? K
    : never]: ParsedSyncLaneStall[K];
};

const NONNEGATIVE_COUNT_FIELDS = {
  workCompletedSincePrevious: true,
  deadLetteredCount: true,
  durableCursorAgeMs: true,
  itemsRemaining: true,
  queueRowsClearedSincePrevious: true,
} as const satisfies Record<keyof StallCounts, true>;

const COUNT_FIELD_NAMES = Object.keys(NONNEGATIVE_COUNT_FIELDS);

describe("syncLaneStall wire schema (ISS-7401)", () => {
  it("pins the producer lane list to the canonical SyncLane", () => {
    expect([...PRODUCER_LANES].sort()).toEqual(Object.values(SyncLane).sort());
  });

  it("carries every field a stall breakdown groups or thresholds on", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      eventWith(VALID_STALL)
    );
    expect(parsed.success).toBe(true);
    const event = parsed.success ? parsed.data : undefined;
    expect(event?.category).toBe("sync.durable_cursor.stalled");
    expect(event?.severity).toBe("error");
    expect(event?.diagnostics?.syncLaneStall).toEqual(VALID_STALL);
  });

  it("accepts every lane the burn-down reports, as ITSELF", () => {
    for (const lane of PRODUCER_LANES) {
      expect(parsedStall({ ...VALID_STALL, lane })).toEqual({
        ...VALID_STALL,
        lane,
      });
    }
  });

  it("keeps a lane only a NEWER desktop knows, coarsened rather than dropped", () => {
    const skewed = { ...VALID_STALL, lane: "trace_ingest" };
    expect(eventAccepts(skewed)).toBe(true);
    expect(parsedStall(skewed)).toEqual({
      ...VALID_STALL,
      lane: SENTINEL_UNKNOWN,
    });
  });

  it("does not pass an unmirrored lane through verbatim", () => {
    expect(parsedStall({ ...VALID_STALL, lane: "session_meta" })?.lane).toBe(
      SENTINEL_UNKNOWN
    );
    expect(eventAccepts({ ...VALID_STALL, lane: 3 })).toBe(false);
  });

  it("accepts every stall kind, as itself", () => {
    for (const kind of PRODUCER_KINDS) {
      expect(parsedStall({ ...VALID_STALL, kind })?.kind).toBe(kind);
    }
  });

  it("keeps a kind only a NEWER desktop knows, coarsened rather than dropped", () => {
    const skewed = { ...VALID_STALL, kind: "cursor_wedged" };
    expect(eventAccepts(skewed)).toBe(true);
    expect(parsedStall(skewed)).toEqual({
      ...VALID_STALL,
      kind: SENTINEL_UNKNOWN,
    });
    expect(eventAccepts({ ...VALID_STALL, kind: 7 })).toBe(false);
  });

  it("validates without the optional measurements, which are omitted not zeroed", () => {
    const parsed = parsedStall({
      lane: "component_inventory",
      kind: "cursor_frozen",
      workCompletedSincePrevious: 47,
      deadLetteredCount: 0,
    });
    expect(parsed).toEqual({
      lane: "component_inventory",
      kind: "cursor_frozen",
      workCompletedSincePrevious: 47,
      deadLetteredCount: 0,
    });
    expect(parsed).not.toHaveProperty("itemsRemaining");
    expect(parsed).not.toHaveProperty("durableCursorAgeMs");
  });

  it("carries a reported cleared-row count of ZERO, which is not the same as absent", () => {
    expect(
      parsedStall({ ...VALID_STALL, queueRowsClearedSincePrevious: 0 })
    ).toEqual({ ...VALID_STALL, queueRowsClearedSincePrevious: 0 });
    expect(parsedStall(VALID_STALL)).not.toHaveProperty(
      "queueRowsClearedSincePrevious"
    );
  });

  it.each(COUNT_FIELD_NAMES)("rejects a negative %s", (field) => {
    const payload = { ...VALID_STALL, [field]: -1 };
    expect(eventAccepts(payload)).toBe(false);
    expect(parsedStall(payload)).toBe(undefined);
  });

  it.each(COUNT_FIELD_NAMES)("rejects a fractional %s", (field) => {
    const payload = { ...VALID_STALL, [field]: 1.5 };
    expect(eventAccepts(payload)).toBe(false);
    expect(parsedStall(payload)).toBe(undefined);
  });

  it("strips a field the schema does not mirror", () => {
    const result = parsedStall({
      ...VALID_STALL,
      transcriptPath: "/Users/someone/.claude/projects/x/a.jsonl",
    });
    expect(result).toEqual(VALID_STALL);
    expect(result).not.toHaveProperty("transcriptPath");
  });

  it("ISS-9744: accepts every dead-letter basis the producer states, as ITSELF", () => {
    for (const deadLetteredBasis of PRODUCER_DEAD_LETTERED_BASES) {
      expect(parsedStall({ ...VALID_STALL, deadLetteredBasis })).toEqual({
        ...VALID_STALL,
        deadLetteredBasis,
      });
    }
  });

  it("ISS-9744: keeps a basis only a NEWER desktop knows, coarsened rather than dropped", () => {
    const skewed = {
      ...VALID_STALL,
      deadLetteredBasis: "permanent_loss_total",
    };
    expect(eventAccepts(skewed)).toBe(true);
    expect(parsedStall(skewed)).toEqual({
      ...VALID_STALL,
      deadLetteredBasis: SENTINEL_UNKNOWN,
    });
    expect(eventAccepts({ ...VALID_STALL, deadLetteredBasis: 3 })).toBe(false);
  });

  it("ISS-9744: keeps absent and stated bases DISTINGUISHABLE", () => {
    expect(parsedStall(VALID_STALL)).not.toHaveProperty("deadLetteredBasis");
    expect(
      parsedStall({ ...VALID_STALL, deadLetteredBasis: "abandoned_id_ledger" })
    ).toHaveProperty("deadLetteredBasis", "abandoned_id_ledger");
  });

  it("keeps the event valid when the family is absent", () => {
    const parsed = desktopTelemetryEventSchema.safeParse({
      ...eventWith(VALID_STALL),
      diagnostics: {},
    });
    expect(parsed.success).toBe(true);
    expect(
      parsed.success ? parsed.data.diagnostics?.syncLaneStall : "unset"
    ).toBeUndefined();
  });
});

describe("syncLaneStall through sanitizeDesktopTelemetryDiagnostics (ISS-7401)", () => {
  it("survives alongside a sibling field that IS scrubbed", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      syncLaneStall: { ...VALID_STALL },
      logTail: "password=hunter2\nstill here",
    });
    expect(sanitized?.syncLaneStall).toEqual(VALID_STALL);
    expect(sanitized?.logTail).not.toContain("hunter2");
  });
});
