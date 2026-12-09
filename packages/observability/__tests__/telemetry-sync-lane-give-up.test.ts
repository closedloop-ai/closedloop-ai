import {
  LaneGiveUpSource,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { describe, expect, it } from "vitest";
import { sanitizeDesktopTelemetryDiagnostics } from "../telemetry/emitter";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const PRODUCER_REASONS = [
  "ack_clear_failed",
  "ack_omitted",
  "ack_timeout",
  "generation_conflict",
  "part_conflict",
  "protocol_unsupported",
  "rate_limited",
  "session_missing",
  "source_missing",
  "transport_timeout",
  "transport_unavailable",
  "ingestion_failed",
  "upload_conflict",
  "validation_failed",
  "feature_disabled",
  "locally_oversized",
  "target_not_owned",
  "transport_error",
  "unauthenticated",
  "unhydratable",
  "lane_gave_up",
  "local_read_failed",
] as const;

const PRODUCER_TRIGGERS = ["event", "window"] as const;

const PRODUCER_SOURCES = ["environmental_gate", "row_ceiling"] as const;

const SENTINEL_UNKNOWN = "unknown";

const VALID_GAVE_UP = {
  lane: "component_inventory",
  reason: "unauthenticated",
  stalledForMs: 86_400_123,
  itemsOwed: 11,
} as const;

function eventWith(diagnostics: unknown, category: TelemetryCategory) {
  return {
    schemaVersion: "1",
    category,
    severity: "error",
    timestamp: "2026-09-10T00:00:00.000Z",
    trace: { commandId: "", operationId: "", computeTargetId: "target-1" },
    diagnostics,
  };
}

function parsedGaveUp(syncLaneGaveUp: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith({ syncLaneGaveUp }, TelemetryCategory.SyncLaneGaveUp)
  );
  return parsed.success ? parsed.data.diagnostics?.syncLaneGaveUp : undefined;
}

function parsedReArmed(syncLaneReArmed: unknown) {
  const parsed = desktopTelemetryEventSchema.safeParse(
    eventWith({ syncLaneReArmed }, TelemetryCategory.SyncLaneReArmed)
  );
  return parsed.success ? parsed.data.diagnostics?.syncLaneReArmed : undefined;
}

function eventAccepts(diagnostics: unknown, category: TelemetryCategory) {
  return desktopTelemetryEventSchema.safeParse(eventWith(diagnostics, category))
    .success;
}

describe("syncLaneGaveUp wire schema (ISS-9418)", () => {
  it("pins the producer reason list to the canonical SyncReason", () => {
    expect([...PRODUCER_REASONS].sort()).toEqual(
      Object.values(SyncReason).sort()
    );
  });

  it("pins the producer source list to the canonical LaneGiveUpSource", () => {
    expect([...PRODUCER_SOURCES].sort()).toEqual(
      Object.values(LaneGiveUpSource).sort()
    );
  });

  it("carries every dimension an operator groups by", () => {
    expect(parsedGaveUp(VALID_GAVE_UP)).toEqual(VALID_GAVE_UP);
  });

  it("keeps every in-tree reason as ITSELF", () => {
    for (const reason of PRODUCER_REASONS) {
      expect(parsedGaveUp({ ...VALID_GAVE_UP, reason })?.reason).toBe(reason);
    }
  });

  it("coarsens a reason only a newer desktop knows, and keeps the event", () => {
    const parsed = parsedGaveUp({
      ...VALID_GAVE_UP,
      reason: "quantum_entanglement_lost",
    });

    expect(parsed?.reason).toBe(SENTINEL_UNKNOWN);
    expect(parsed?.lane).toBe(VALID_GAVE_UP.lane);
    expect(parsed?.stalledForMs).toBe(VALID_GAVE_UP.stalledForMs);
  });

  it("keeps an OMITTED reason omitted, and keeps the event", () => {
    const { reason, ...withoutReason } = VALID_GAVE_UP;
    const parsed = parsedGaveUp(withoutReason);

    expect(parsed).not.toBeUndefined();
    expect(Object.hasOwn(parsed ?? {}, "reason")).toBe(false);
    expect(parsed?.lane).toBe(VALID_GAVE_UP.lane);
    expect(parsed?.stalledForMs).toBe(VALID_GAVE_UP.stalledForMs);
    expect(parsed?.itemsOwed).toBe(VALID_GAVE_UP.itemsOwed);
  });

  it("keeps an OMITTED itemsOwed omitted rather than defaulting it to zero", () => {
    const { itemsOwed, ...withoutOwed } = VALID_GAVE_UP;
    const parsed = parsedGaveUp(withoutOwed);

    expect(parsed).not.toBeUndefined();
    expect(parsed?.itemsOwed).toBeUndefined();
    expect(Object.hasOwn(parsed ?? {}, "itemsOwed")).toBe(false);
  });

  it("REFUSES a negative duration rather than recording it", () => {
    expect(
      eventAccepts(
        { syncLaneGaveUp: { ...VALID_GAVE_UP, stalledForMs: -1 } },
        TelemetryCategory.SyncLaneGaveUp
      )
    ).toBe(false);
  });

  it("keeps an OMITTED stalledForMs omitted rather than defaulting it to zero", () => {
    const { stalledForMs, ...withoutDuration } = VALID_GAVE_UP;
    const parsed = parsedGaveUp(withoutDuration);

    expect(parsed).not.toBeUndefined();
    expect(Object.hasOwn(parsed ?? {}, "stalledForMs")).toBe(false);
    expect(parsed?.lane).toBe(VALID_GAVE_UP.lane);
    expect(parsed?.reason).toBe(VALID_GAVE_UP.reason);
    expect(parsed?.itemsOwed).toBe(VALID_GAVE_UP.itemsOwed);
  });

  it("keeps every in-tree producer as ITSELF", () => {
    for (const source of PRODUCER_SOURCES) {
      expect(parsedGaveUp({ ...VALID_GAVE_UP, source })?.source).toBe(source);
    }
  });

  it("coarsens a producer only a newer desktop knows, and keeps the event", () => {
    const parsed = parsedGaveUp({
      ...VALID_GAVE_UP,
      source: "a_producer_this_build_never_heard_of",
    });

    expect(parsed?.source).toBe(SENTINEL_UNKNOWN);
    expect(parsed?.lane).toBe(VALID_GAVE_UP.lane);
    expect(parsed?.reason).toBe(VALID_GAVE_UP.reason);
    expect(parsed?.stalledForMs).toBe(VALID_GAVE_UP.stalledForMs);
  });

  it("keeps an OMITTED producer omitted, and keeps the event", () => {
    const parsed = parsedGaveUp(VALID_GAVE_UP);

    expect(parsed).not.toBeUndefined();
    expect(Object.hasOwn(parsed ?? {}, "source")).toBe(false);
    expect(parsed?.lane).toBe(VALID_GAVE_UP.lane);
  });

  it("carries the count the ceiling ABANDONED, distinct from the remainder", () => {
    const parsed = parsedGaveUp({ ...VALID_GAVE_UP, deadLetteredCount: 7 });

    expect(parsed?.deadLetteredCount).toBe(7);
    expect(parsed?.itemsOwed).toBe(VALID_GAVE_UP.itemsOwed);
  });

  it("keeps an OMITTED deadLetteredCount omitted - a lane with no queue abandoned nothing", () => {
    const parsed = parsedGaveUp(VALID_GAVE_UP);

    expect(Object.hasOwn(parsed ?? {}, "deadLetteredCount")).toBe(false);
  });

  it("survives the redaction pass beside a scrubbed sibling", () => {
    const sanitized = sanitizeDesktopTelemetryDiagnostics({
      syncLaneGaveUp: { ...VALID_GAVE_UP },
      logTail: "/Users/someone/Library/Application Support/secret.log",
    });

    expect(sanitized?.syncLaneGaveUp).toEqual(VALID_GAVE_UP);
  });
});

describe("syncLaneReArmed wire schema (ISS-9418)", () => {
  it("keeps every in-tree trigger as ITSELF", () => {
    for (const trigger of PRODUCER_TRIGGERS) {
      expect(
        parsedReArmed({ lane: "component_inventory", trigger })?.trigger
      ).toBe(trigger);
    }
  });

  it("coarsens a door only a newer desktop knows, and keeps the event", () => {
    const parsed = parsedReArmed({
      lane: "component_inventory",
      trigger: "a_door_this_build_never_heard_of",
    });

    expect(parsed?.trigger).toBe(SENTINEL_UNKNOWN);
    expect(parsed?.lane).toBe("component_inventory");
  });

  it("keeps an ABSENT trigger absent - a lane that answered came through no door", () => {
    const parsed = parsedReArmed({ lane: "session_metadata" });

    expect(parsed).toEqual({ lane: "session_metadata" });
    expect(Object.hasOwn(parsed ?? {}, "trigger")).toBe(false);
  });

  it("carries the duration the lane was given up", () => {
    expect(
      parsedReArmed({
        lane: "component_inventory",
        trigger: "window",
        gaveUpForMs: 300_001,
      })
    ).toEqual({
      lane: "component_inventory",
      trigger: "window",
      gaveUpForMs: 300_001,
    });
  });
});
