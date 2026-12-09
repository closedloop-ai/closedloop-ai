import { describe, expect, it } from "vitest";
import {
  parseTraceDurationMs,
  TRACE_DURATION_MAX_CHARS,
} from "./trace-duration";

const SECOND_MS = 1000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

describe("parseTraceDurationMs (ISS-4675)", () => {
  it("reads every shape formatTraceDuration emits", () => {
    expect(parseTraceDurationMs("45s")).toBe(45 * SECOND_MS);
    expect(parseTraceDurationMs("30m")).toBe(30 * MINUTE_MS);
    expect(parseTraceDurationMs("4h")).toBe(4 * HOUR_MS);
    expect(parseTraceDurationMs("4h 54m")).toBe(4 * HOUR_MS + 54 * MINUTE_MS);
    expect(parseTraceDurationMs("3h 33m")).toBe(3 * HOUR_MS + 33 * MINUTE_MS);
  });

  it("also reads the calendar-fallback formatDuration shapes", () => {
    expect(parseTraceDurationMs("30m 12s")).toBe(
      30 * MINUTE_MS + 12 * SECOND_MS
    );
    expect(parseTraceDurationMs("12s")).toBe(12 * SECOND_MS);
  });

  it("tolerates surrounding whitespace and mixed case", () => {
    expect(parseTraceDurationMs("  4H 54M  ")).toBe(
      4 * HOUR_MS + 54 * MINUTE_MS
    );
  });

  it("distinguishes a MEASURED zero from an unreadable value", () => {
    expect(parseTraceDurationMs("0s")).toBe(0);
    expect(parseTraceDurationMs("unknown")).toBeNull();
    expect(parseTraceDurationMs("—")).toBeNull();
    expect(parseTraceDurationMs("")).toBeNull();
    expect(parseTraceDurationMs("   ")).toBeNull();
    expect(parseTraceDurationMs(null)).toBeNull();
    expect(parseTraceDurationMs(undefined)).toBeNull();
  });

  it("returns null (never NaN) for a unit token that names an Object.prototype member", () => {
    expect(parseTraceDurationMs("5constructor")).toBeNull();
    expect(parseTraceDurationMs("5toString")).toBeNull();
    expect(parseTraceDurationMs("4h 5valueOf")).toBeNull();
  });

  it("degrades to null (not a partial) on an unknown unit from a newer producer", () => {
    expect(parseTraceDurationMs("2d 4h")).toBeNull();
    expect(parseTraceDurationMs("3d")).toBeNull();
  });

  it("keeps a legacy baked-in label from breaking the parse", () => {
    expect(parseTraceDurationMs("41s idle")).toBe(41 * SECOND_MS);
    expect(parseTraceDurationMs("4h 54m IDLE")).toBe(
      4 * HOUR_MS + 54 * MINUTE_MS
    );
    expect(parseTraceDurationMs("idle")).toBeNull();
  });

  it("rejects a PARTIALLY matched payload instead of reading the fragment it recognizes", () => {
    expect(parseTraceDurationMs("-5m")).toBeNull();
    expect(parseTraceDurationMs("garbage 5m")).toBeNull();
    expect(parseTraceDurationMs("5m garbage")).toBeNull();
    expect(parseTraceDurationMs("~4h 54m")).toBeNull();
    expect(parseTraceDurationMs("4h, 54m")).toBeNull();
    expect(parseTraceDurationMs("about 4h")).toBeNull();
    expect(parseTraceDurationMs("4h 54")).toBeNull();
  });

  it("rejects a value longer than the ingest bound", () => {
    const overLong = `${"9".repeat(TRACE_DURATION_MAX_CHARS)}h 54m`;
    expect(overLong.length).toBeGreaterThan(TRACE_DURATION_MAX_CHARS);
    expect(parseTraceDurationMs(overLong)).toBeNull();
    expect("99999h 59m idle".length).toBeLessThanOrEqual(
      TRACE_DURATION_MAX_CHARS
    );
    expect(parseTraceDurationMs("99999h 59m idle")).toBe(
      99_999 * HOUR_MS + 59 * MINUTE_MS
    );
  });
});
