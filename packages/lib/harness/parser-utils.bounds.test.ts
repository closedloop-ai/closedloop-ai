import { describe, expect, it } from "vitest";
import {
  isValidTurnDurationMs,
  noteTimestamp,
  pushTurnDuration,
  safeJson,
} from "./parser-utils";
import type { NormalizedTurnDuration } from "./types";

function emptyBounds(): {
  firstTimestamp: string | null;
  lastTimestamp: string | null;
} {
  return { firstTimestamp: null, lastTimestamp: null };
}

describe("noteTimestamp", () => {
  it("seeds both bounds from the first timestamp it sees", () => {
    const bounds = emptyBounds();
    expect(noteTimestamp(bounds, "2026-07-09T12:00:00.000Z")).toBe(
      "2026-07-09T12:00:00.000Z"
    );
    expect(bounds.firstTimestamp).toBe("2026-07-09T12:00:00.000Z");
    expect(bounds.lastTimestamp).toBe("2026-07-09T12:00:00.000Z");
  });

  it("widens the window in BOTH directions, independently", () => {
    const bounds = emptyBounds();
    noteTimestamp(bounds, "2026-07-09T12:00:00.000Z");
    noteTimestamp(bounds, "2026-07-09T14:00:00.000Z");
    noteTimestamp(bounds, "2026-07-09T10:00:00.000Z");
    expect(bounds.firstTimestamp).toBe("2026-07-09T10:00:00.000Z");
    expect(bounds.lastTimestamp).toBe("2026-07-09T14:00:00.000Z");
  });

  it("does not move a bound when the new stamp is inside the window", () => {
    const bounds = emptyBounds();
    noteTimestamp(bounds, "2026-07-09T10:00:00.000Z");
    noteTimestamp(bounds, "2026-07-09T14:00:00.000Z");
    noteTimestamp(bounds, "2026-07-09T12:00:00.000Z");
    expect(bounds.firstTimestamp).toBe("2026-07-09T10:00:00.000Z");
    expect(bounds.lastTimestamp).toBe("2026-07-09T14:00:00.000Z");
  });

  it("returns null and leaves the bounds untouched for an unusable stamp", () => {
    const bounds = emptyBounds();
    noteTimestamp(bounds, "2026-07-09T12:00:00.000Z");
    expect(noteTimestamp(bounds, null)).toBeNull();
    expect(noteTimestamp(bounds, undefined)).toBeNull();
    expect(noteTimestamp(bounds, { at: 1 })).toBeNull();
    expect(bounds.firstTimestamp).toBe("2026-07-09T12:00:00.000Z");
    expect(bounds.lastTimestamp).toBe("2026-07-09T12:00:00.000Z");
  });

  it("normalizes an epoch number before comparing it", () => {
    const bounds = emptyBounds();
    noteTimestamp(bounds, "2026-07-09T12:00:00.000Z");
    noteTimestamp(bounds, 1_000_000_000_000);
    expect(bounds.firstTimestamp).toBe("2001-09-09T01:46:40.000Z");
    expect(bounds.lastTimestamp).toBe("2026-07-09T12:00:00.000Z");
  });
});

describe("pushTurnDuration", () => {
  it("pushes a duration stamped at the END of the turn", () => {
    const out: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      out,
      "2026-07-09T12:00:00.000Z",
      "2026-07-09T12:00:05.000Z"
    );
    expect(out).toEqual([
      { durationMs: 5000, timestamp: "2026-07-09T12:00:05.000Z" },
    ]);
  });

  it("requires BOTH timestamps, not either", () => {
    const out: NormalizedTurnDuration[] = [];
    pushTurnDuration(out, null, "2026-07-09T12:00:05.000Z");
    pushTurnDuration(out, "2026-07-09T12:00:00.000Z", null);
    pushTurnDuration(out, null, null);
    expect(out).toHaveLength(0);
  });

  it("rejects a negative duration instead of recording it", () => {
    const out: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      out,
      "2026-07-09T12:00:05.000Z",
      "2026-07-09T12:00:00.000Z"
    );
    expect(out).toHaveLength(0);
  });

  it("keeps a zero-length turn, which is legitimate", () => {
    const out: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      out,
      "2026-07-09T12:00:00.000Z",
      "2026-07-09T12:00:00.000Z"
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.durationMs).toBe(0);
  });

  it("rejects an unparseable stamp rather than pushing NaN", () => {
    const out: NormalizedTurnDuration[] = [];
    pushTurnDuration(out, "not-a-date", "2026-07-09T12:00:05.000Z");
    pushTurnDuration(out, "2026-07-09T12:00:00.000Z", "not-a-date");
    expect(out).toHaveLength(0);
  });
});

describe("safeJson — absent vs unreadable", () => {
  it("maps undefined to null rather than passing it through", () => {
    expect(safeJson(undefined)).toBeNull();
    expect(safeJson(null)).toBeNull();
  });

  it("returns a non-JSON string verbatim rather than dropping it", () => {
    expect(safeJson("{not json")).toBe("{not json");
    expect(safeJson('{"a":1}')).toEqual({ a: 1 });
  });

  it("returns objects and non-string primitives as-is", () => {
    const obj = { a: 1 };
    expect(safeJson(obj)).toBe(obj);
    expect(safeJson(42)).toBe(42);
    expect(safeJson(true)).toBe(true);
  });
});

describe("isValidTurnDurationMs", () => {
  it("admits zero, a positive integer and a fractional millisecond", () => {
    expect(isValidTurnDurationMs(0)).toBe(true);
    expect(isValidTurnDurationMs(5000)).toBe(true);
    expect(isValidTurnDurationMs(1.5)).toBe(true);
  });

  it("refuses a negative, a non-finite and a NaN duration", () => {
    expect(isValidTurnDurationMs(-1)).toBe(false);
    expect(isValidTurnDurationMs(-5000)).toBe(false);
    expect(isValidTurnDurationMs(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidTurnDurationMs(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(isValidTurnDurationMs(Number.NaN)).toBe(false);
  });
});
