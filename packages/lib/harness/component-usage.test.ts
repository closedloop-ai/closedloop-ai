import { describe, expect, test } from "vitest";
import {
  foldComponentUsage,
  foldSubagentComponentUsage,
  foldSubagentTokenRecords,
  foldTokenRecords,
  groupSubagentTokenRecords,
} from "./component-usage";
import type { NormalizedTokenRecord } from "./types";

const REVIEWER = "019ec93a-b1f0-7140-b416-5e653d85dd67";
const EXPLORER = "019ec93a-b1f0-7140-b416-5e653d85dd68";

function record(
  overrides: Partial<NormalizedTokenRecord> &
    Pick<NormalizedTokenRecord, "model">
): NormalizedTokenRecord {
  return {
    timestamp: "2026-08-19T09:00:00.000Z",
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    ...overrides,
  };
}

const SERIES: NormalizedTokenRecord[] = [
  record({ model: "claude-opus-4-8", input: 100, output: 10 }),
  record({
    model: "claude-opus-4-8",
    input: 7,
    output: 3,
    subagentId: REVIEWER,
  }),
  record({
    model: "claude-sonnet-4-8",
    input: 40,
    output: 4,
    subagentId: EXPLORER,
  }),
  record({ model: "claude-opus-4-8", input: 200, output: 20 }),
  record({
    model: "claude-sonnet-4-8",
    input: 5,
    output: 1,
    cacheRead: 9,
    cacheWrite: 2,
    subagentId: REVIEWER,
  }),
];

describe("foldSubagentComponentUsage", () => {
  test("attributes each subagent only its own round-trips", () => {
    const usage = foldSubagentComponentUsage(SERIES);

    expect([...usage.keys()].sort()).toEqual([REVIEWER, EXPLORER].sort());
    expect(usage.get(REVIEWER)).toEqual({
      model: null,
      inputTokens: 12,
      outputTokens: 4,
      cacheReadTokens: 9,
      cacheWriteTokens: 2,
    });
    expect(usage.get(EXPLORER)).toEqual({
      model: "claude-sonnet-4-8",
      inputTokens: 40,
      outputTokens: 4,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  test("returns nothing for a series with no subagent-attributed record", () => {
    expect(
      foldSubagentComponentUsage([
        record({ model: "claude-opus-4-8", input: 100, output: 10 }),
      ]).size
    ).toBe(0);
    expect(foldSubagentComponentUsage(undefined).size).toBe(0);
    expect(
      foldSubagentComponentUsage([
        record({
          model: "claude-opus-4-8",
          input: 100,
          output: 10,
          subagentId: "",
        }),
      ]).size
    ).toBe(0);
  });
});

describe("foldComponentUsage", () => {
  test("reports no telemetry for an empty count map", () => {
    expect(foldComponentUsage({})).toBeUndefined();
  });
});

describe("cache-write TTL survives both folds (ISS-7261)", () => {
  test("the per-subagent fold sums the split across a subagent's records", () => {
    const usage = foldSubagentComponentUsage([
      record({
        model: "claude-sonnet-4-5",
        cacheWrite: 300,
        cacheWriteTtl: { fiveM: 100, oneH: 200 },
        subagentId: REVIEWER,
      }),
      record({
        model: "claude-sonnet-4-5",
        cacheWrite: 50,
        cacheWriteTtl: { fiveM: 20, oneH: 30 },
        subagentId: REVIEWER,
      }),
      record({
        model: "claude-sonnet-4-5",
        cacheWrite: 10,
        subagentId: EXPLORER,
      }),
    ]);

    expect(usage.get(REVIEWER)?.cacheWriteTtl).toEqual({
      fiveM: 120,
      oneH: 230,
    });
    expect(usage.get(REVIEWER)?.cacheWriteTokens).toBe(350);
    expect(usage.get(EXPLORER)?.cacheWriteTtl).toBeUndefined();
  });

  test("the per-model fold sums the split across models", () => {
    expect(
      foldComponentUsage({
        "claude-opus-4-8": {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 400,
          cacheWriteTtl: { fiveM: 150, oneH: 250 },
        },
        "claude-sonnet-4-8": {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 60,
          cacheWriteTtl: { fiveM: 10, oneH: 50 },
        },
      })?.cacheWriteTtl
    ).toEqual({ fiveM: 160, oneH: 300 });
  });

  test("absence stays absent when no record reported a split", () => {
    expect(
      foldSubagentComponentUsage([
        record({
          model: "claude-opus-4-8",
          cacheWrite: 90,
          subagentId: REVIEWER,
        }),
      ]).get(REVIEWER)
    ).not.toHaveProperty("cacheWriteTtl");
  });
});

describe("foldSubagentComponentUsage truncation refusal", () => {
  test("attributes nothing when the series was cut short", () => {
    const usage = foldSubagentComponentUsage(SERIES, {
      droppedRecords: 3,
      droppedTokens: { input: 900, output: 90, cacheRead: 0, cacheWrite: 0 },
    });

    expect(usage.size).toBe(0);
    expect(foldSubagentComponentUsage(SERIES).size).toBe(2);
  });
});

describe("foldSubagentComponentUsage untrusted model ids", () => {
  test("a `__proto__` model id does not reach Object.prototype", () => {
    const usage = foldSubagentComponentUsage([
      record({ model: "__proto__", input: 5, output: 2, subagentId: REVIEWER }),
      record({
        model: "constructor",
        input: 3,
        output: 1,
        subagentId: REVIEWER,
      }),
    ]);

    expect(usage.get(REVIEWER)).toEqual({
      model: null,
      inputTokens: 8,
      outputTokens: 3,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(Object.hasOwn({}, "input")).toBe(false);
    expect(({} as Record<string, unknown>).input).toBeUndefined();
  });
});

describe("groupSubagentTokenRecords (ISS-7361)", () => {
  test("keeps each subagent's own records whole and in series order", () => {
    const grouped = groupSubagentTokenRecords(SERIES);

    expect([...grouped.keys()].sort()).toEqual([REVIEWER, EXPLORER].sort());
    expect(grouped.get(REVIEWER)).toEqual([SERIES[1], SERIES[4]]);
    expect(grouped.get(EXPLORER)).toEqual([SERIES[2]]);
  });

  test("attributes nothing when the series was cut short", () => {
    const grouped = groupSubagentTokenRecords(SERIES, {
      droppedRecords: 3,
      droppedTokens: { input: 900, output: 90, cacheRead: 0, cacheWrite: 0 },
    });

    expect(grouped.size).toBe(0);
    expect(groupSubagentTokenRecords(undefined).size).toBe(0);
  });

  test("folding the groups is the per-subagent fold", () => {
    expect(foldSubagentTokenRecords(groupSubagentTokenRecords(SERIES))).toEqual(
      foldSubagentComponentUsage(SERIES)
    );
    expect(foldTokenRecords([SERIES[1], SERIES[4]])).toEqual(
      foldSubagentComponentUsage(SERIES).get(REVIEWER)
    );
    expect(foldTokenRecords([])).toBeUndefined();
  });
});
