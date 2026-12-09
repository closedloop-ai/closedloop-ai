import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { activitySegmentRow as row } from "./activity-segment-aggregation.test-fixtures.ts";
import {
  type ActivitySegmentTokenEvent,
  buildActivitySegments,
} from "./activity-segment-aggregation.ts";

const OVERLAPPING_TILING: SyncedActivitySegmentRow[] = [
  row({ phase: "plan", startMs: 0, endMs: 200 }),
  row({ phase: "implement", startMs: 100, endMs: 300 }),
];

const EVENTS: ActivitySegmentTokenEvent[] = [
  {
    tMs: 50,
    costUsd: 1.0,
    inputTokens: 100,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
  {
    tMs: 150,
    costUsd: 2.0,
    inputTokens: 200,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
  {
    tMs: 250,
    costUsd: 0.75,
    inputTokens: 50,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
];

const TOTAL_COST_USD = 3.75;
const TOTAL_INPUT_TOKENS = 350;

describe("ISS-5000: the activity breakdown sums to the session total on an overlapping tiling", () => {
  it("prices the contested event once across the whole breakdown", () => {
    const segments = buildActivitySegments(OVERLAPPING_TILING, EVENTS);

    const breakdownCost = segments.reduce(
      (sum, segment) => sum + segment.costUsd,
      0
    );
    const breakdownInput = segments.reduce(
      (sum, segment) => sum + segment.inputTokens,
      0
    );

    expect(breakdownCost).toBeCloseTo(TOTAL_COST_USD, 10);
    expect(breakdownInput).toBe(TOTAL_INPUT_TOKENS);
  });

  it("still reconciles when the overlap swallows an entire shorter phase", () => {
    const nested = [
      row({ phase: "plan", startMs: 0, endMs: 400 }),
      row({ phase: "review", startMs: 100, endMs: 200 }),
    ];

    const segments = buildActivitySegments(nested, EVENTS);
    const breakdownCost = segments.reduce(
      (sum, segment) => sum + segment.costUsd,
      0
    );

    expect(breakdownCost).toBeCloseTo(TOTAL_COST_USD, 10);
  });
});
