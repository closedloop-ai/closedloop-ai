import { describe, expect, it } from "vitest";
import { msToIso, pushTurnDuration, toIso } from "./parser-utils";
import type { NormalizedTurnDuration } from "./types";

describe("toIso — seconds-epoch input (<1e12)", () => {
  it("multiplies a seconds-epoch by 1000 before constructing the Date", () => {
    const resultSec = toIso(1_700_000_000);
    const resultMs = toIso(1_700_000_000_000);
    expect(resultSec).toBe(resultMs);
    expect(resultSec).toBe(new Date(1_700_000_000_000).toISOString());
    expect(resultSec).not.toBe(new Date(1_700_000_000).toISOString());
  });
});

describe("toIso — ms-epoch input (>=1e12)", () => {
  it("uses a ms-epoch (>=1e12) directly without multiplying by 1000", () => {
    expect(toIso(1_700_000_000_000)).toBe(
      new Date(1_700_000_000_000).toISOString()
    );
  });

  it("boundary: 1e12 exactly is treated as ms-epoch", () => {
    expect(toIso(1e12)).toBe(new Date(1e12).toISOString());
  });
});

describe("toIso — invalid number", () => {
  it("returns null for NaN (unparseable numeric timestamp)", () => {
    expect(toIso(Number.NaN)).toBeNull();
  });

  it("returns null for Infinity (isNaN(new Date(Infinity).getTime()) is true)", () => {
    expect(toIso(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("toIso — non-null non-number non-string fallthrough (implicit else, line ~101)", () => {
  it("returns null for a plain object (not null, not number, not string)", () => {
    expect(toIso({})).toBeNull();
  });

  it("returns null for an array", () => {
    expect(toIso([])).toBeNull();
  });

  it("returns null for a boolean", () => {
    expect(toIso(true)).toBeNull();
    expect(toIso(false)).toBeNull();
  });
});

describe("pushTurnDuration", () => {
  it("does not push when startedAt is null (early return)", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(durations, null, "2024-01-01T00:00:01.000Z");
    expect(durations).toEqual([]);
  });

  it("does not push when endedAt is null (early return)", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(durations, "2024-01-01T00:00:00.000Z", null);
    expect(durations).toEqual([]);
  });

  it("does not push when both timestamps are null", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(durations, null, null);
    expect(durations).toEqual([]);
  });

  it("does not push when endedAt is before startedAt (negative durationMs)", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      durations,
      "2024-01-01T00:00:05.000Z",
      "2024-01-01T00:00:00.000Z"
    );
    expect(durations).toEqual([]);
  });

  it("pushes a valid entry with exact durationMs when endedAt > startedAt", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      durations,
      "2024-01-01T00:00:00.000Z",
      "2024-01-01T00:00:05.000Z"
    );
    expect(durations).toHaveLength(1);
    expect(durations[0].durationMs).toBe(5000);
    expect(durations[0].timestamp).toBe("2024-01-01T00:00:05.000Z");
  });

  it("pushes a zero-durationMs entry when both timestamps are identical", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      durations,
      "2024-06-01T10:00:00.000Z",
      "2024-06-01T10:00:00.000Z"
    );
    expect(durations).toHaveLength(1);
    expect(durations[0].durationMs).toBe(0);
  });

  it("accumulates multiple entries across repeated calls", () => {
    const durations: NormalizedTurnDuration[] = [];
    pushTurnDuration(
      durations,
      "2024-01-01T00:00:00.000Z",
      "2024-01-01T00:00:02.000Z"
    );
    pushTurnDuration(
      durations,
      "2024-01-01T00:00:03.000Z",
      "2024-01-01T00:00:04.000Z"
    );
    expect(durations).toHaveLength(2);
    expect(durations[0].durationMs).toBe(2000);
    expect(durations[1].durationMs).toBe(1000);
  });
});

describe("one normalizer (ISS-6738)", () => {
  it("agrees on the sub-1e12 epoch that used to differ by 31 years", () => {
    expect(toIso(1_000_000_000)).toBe(toIso(1_000_000_000));
    expect(toIso(1_000_000_000)).toBe("2001-09-09T01:46:40.000Z");
  });

  it("keeps a NEGATIVE epoch in milliseconds, not seconds", () => {
    expect(toIso(-1)).toBe("1969-12-31T23:59:59.999Z");
  });

  it("normalizes a zone-less string as UTC, so output cannot vary by machine", () => {
    expect(toIso("July 9, 2026")).toBe("2026-07-09T00:00:00.000Z");
    expect(toIso("2026-07-09T12:00:00")).toBe("2026-07-09T12:00:00.000Z");
  });

  it("returns null for text that is not a datetime at all", () => {
    expect(toIso("not-a-date")).toBeNull();
    expect(toIso("")).toBeNull();
  });

  it("is idempotent, which is what makes the chained sidecar lane safe", () => {
    const once = toIso("2026-07-09T12:00:00.000Z");
    expect(toIso(once)).toBe(once);
  });
});

describe("msToIso — no seconds heuristic", () => {
  it("reads a sub-1e12 value as milliseconds rather than scaling it", () => {
    expect(msToIso(1_000_000_000)).toBe(new Date(1_000_000_000).toISOString());
    expect(msToIso(1_000_000_000)).not.toBe(toIso(1_000_000_000));
  });

  it("agrees with toIso once the value is unambiguously milliseconds", () => {
    expect(msToIso(1_700_000_000_000)).toBe(toIso(1_700_000_000_000));
  });

  it("keeps the ISS-6417 guard: an epoch no Date can hold is null, not a throw", () => {
    expect(msToIso(9_000_000_000_000_000)).toBeNull();
    expect(msToIso(Number.NaN)).toBeNull();
  });

  it("keeps a corrupt 1970 span from swallowing a later event under lexical containment", () => {
    const startMs = 1_000_000_000;
    const endMs = 2_000_000_000;
    const eventIso = new Date(1_772_000_000_000).toISOString();

    const scaledStart = toIso(startMs) as string;
    const scaledEnd = toIso(endMs) as string;
    expect(eventIso >= scaledStart && eventIso < scaledEnd).toBe(true);

    const start = msToIso(startMs) as string;
    const end = msToIso(endMs) as string;
    expect(eventIso >= start && eventIso < end).toBe(false);
  });
});
