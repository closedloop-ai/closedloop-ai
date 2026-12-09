import type {
  SyncedActivitySegmentRow,
  SyncedAgentSessionTokenUsage,
  TokenEventCostPoint,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  type ActivitySegmentTokenEvent,
  buildActivitySegments,
} from "./activity-segment-aggregation.ts";
import {
  agent,
  event,
} from "./agent-session-detail-projection.test-helpers.ts";
import {
  projectAgentSessionTurnItemsFromEvents,
  turnItemCostBreakpointsMs,
} from "./agent-session-detail-projection.ts";
import { getTurnItemTime } from "./agent-session-projection-utils.ts";

const T0 = Date.UTC(2026, 5, 17, 0, 0, 0);

function iso(offsetMs: number): string {
  return new Date(T0 + offsetMs).toISOString();
}

const events = [
  event({
    externalEventId: "e1",
    eventType: "UserPromptSubmit",
    createdAt: iso(1000),
  }),
  event({
    externalEventId: "e2",
    eventType: "PostToolUse",
    toolName: "Bash",
    createdAt: iso(2000),
  }),
  event({
    externalEventId: "e3",
    eventType: "PostToolUse",
    toolName: "Read",
    createdAt: iso(2500),
  }),
  event({ externalEventId: "e4", eventType: "Stop", createdAt: iso(4000) }),
  event({
    externalEventId: "e5",
    eventType: "PostToolUse",
    toolName: "Edit",
    createdAt: "not-a-date",
  }),
  event({
    externalEventId: "e6",
    eventType: "UserPromptSubmit",
    createdAt: iso(9000),
  }),
];

const metadata = {
  messages: [
    { role: "human", timestamp: iso(500), text: "start" },
    { role: "assistant", timestamp: iso(3000), text: "working" },
    { role: "assistant", timestamp: iso(12_000), text: "done" },
  ],
};

const agents = [
  agent({
    externalAgentId: "sub-1",
    name: "Helper",
    type: "subagent",
    status: "completed",
    startedAt: iso(5000),
    endedAt: iso(7000),
  }),
  agent({
    externalAgentId: "sub-2",
    name: "Late",
    type: "subagent",
    status: "completed",
    updatedAt: iso(11_000),
  }),
  agent({
    externalAgentId: "sub-4",
    name: "Finished",
    type: "subagent",
    status: "completed",
    endedAt: iso(6500),
  }),
  agent({
    externalAgentId: "sub-3",
    name: "Timeless",
    type: "subagent",
    status: "completed",
  }),
];

const segments: SyncedActivitySegmentRow[] = [
  {
    phase: "planning",
    startMs: T0,
    endMs: T0 + 2200,
    confidence: 0.9,
    evidenceLayers: ["declared"],
    version: 1,
  },
  {
    phase: "implementing",
    startMs: T0 + 2200,
    endMs: T0 + 8000,
    confidence: 0.7,
    evidenceLayers: [],
    version: 1,
  },
  {
    phase: "reviewing",
    startMs: T0 + 10_000,
    endMs: T0 + 13_000,
    confidence: 0.5,
    evidenceLayers: [],
    version: 1,
  },
];

const baseInput = {
  sessionId: "sess-1",
  harness: "claude-code",
  primaryModel: "claude-opus",
  humanActor: { name: "Ada", color: "var(--human)" },
  tokenUsageByModel: [] as SyncedAgentSessionTokenUsage[],
  events,
  metadata,
  agents,
};

/** Token events spread across, between, before and after every item and span. */
const rawTokenEvents: ActivitySegmentTokenEvent[] = Array.from(
  { length: 160 },
  (_, index) => ({
    tMs: T0 - 2000 + index * 100,
    costUsd: index % 5 === 0 ? 0 : (index % 7) * 0.013,
    inputTokens: index,
    outputTokens: index * 2,
    cacheReadTokens: index % 3,
    cacheWriteTokens: index % 4,
  })
);

/**
 * The Postgres side's `width_bucket` over sorted breakpoints, in JS: bucket i
 * holds the events at or after breakpoint i-1 and before breakpoint i, and is
 * represented at its earliest event.
 */
function bucketTokenEvents(
  tokenEvents: readonly ActivitySegmentTokenEvent[],
  breakpoints: readonly number[]
): ActivitySegmentTokenEvent[] {
  const buckets = new Map<number, ActivitySegmentTokenEvent>();
  for (const tokenEvent of tokenEvents) {
    const bucket = breakpoints.filter((ms) => ms <= tokenEvent.tMs).length;
    const current = buckets.get(bucket);
    if (current) {
      current.tMs = Math.min(current.tMs, tokenEvent.tMs);
      current.costUsd += tokenEvent.costUsd;
      current.inputTokens += tokenEvent.inputTokens;
      current.outputTokens += tokenEvent.outputTokens;
      current.cacheReadTokens += tokenEvent.cacheReadTokens;
      current.cacheWriteTokens += tokenEvent.cacheWriteTokens;
    } else {
      buckets.set(bucket, { ...tokenEvent });
    }
  }
  return [...buckets.values()];
}

function toCostPoints(
  tokenEvents: readonly ActivitySegmentTokenEvent[]
): TokenEventCostPoint[] {
  return tokenEvents.map(({ tMs, costUsd }) => ({ tMs, costUsd }));
}

function costColumns(items: readonly TurnItem[]) {
  return items.map((item) => ({
    type: item.type,
    tMs: getTurnItemTime(item),
    costDelta: "costDelta" in item ? item.costDelta : undefined,
    cum: "cum" in item ? item.cum : undefined,
  }));
}

describe("turnItemCostBreakpointsMs", () => {
  it("contains the timestamp of every turn item the projection builds", () => {
    const breakpoints = new Set(turnItemCostBreakpointsMs(baseInput));
    const items = projectAgentSessionTurnItemsFromEvents(baseInput);

    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      const itemMs = getTurnItemTime(item);
      if (Number.isFinite(itemMs)) {
        expect(breakpoints).toContain(itemMs);
      }
    }
  });

  it("returns finite, ascending, distinct breakpoints", () => {
    const breakpoints = turnItemCostBreakpointsMs(baseInput);

    expect(breakpoints.every(Number.isFinite)).toBe(true);
    expect(breakpoints).toEqual(
      [...new Set(breakpoints)].sort((a, b) => a - b)
    );
  });

  it("attributes per-turn cost from interval sums exactly as from the raw events", () => {
    const breakpoints = turnItemCostBreakpointsMs(baseInput);
    const bucketed = bucketTokenEvents(rawTokenEvents, breakpoints);

    expect(bucketed.length).toBeLessThan(rawTokenEvents.length);
    const fromRaw = projectAgentSessionTurnItemsFromEvents({
      ...baseInput,
      tokenEvents: toCostPoints(rawTokenEvents),
    });
    const fromBuckets = projectAgentSessionTurnItemsFromEvents({
      ...baseInput,
      tokenEvents: toCostPoints(bucketed),
    });

    const raw = costColumns(fromRaw);
    const summed = costColumns(fromBuckets);
    expect(summed.map(({ type, tMs }) => ({ type, tMs }))).toEqual(
      raw.map(({ type, tMs }) => ({ type, tMs }))
    );
    summed.forEach((column, index) => {
      expect(column.costDelta ?? 0).toBeCloseTo(raw[index]?.costDelta ?? 0, 9);
      expect(column.cum ?? 0).toBeCloseTo(raw[index]?.cum ?? 0, 9);
    });
  });

  it("bins interval sums into phases exactly as the raw events once span bounds are breakpoints", () => {
    const breakpoints = [
      ...turnItemCostBreakpointsMs(baseInput),
      ...segments.flatMap((row) => [row.startMs, row.endMs]),
    ].sort((a, b) => a - b);
    const bucketed = bucketTokenEvents(rawTokenEvents, breakpoints);

    const fromRaw = buildActivitySegments(segments, rawTokenEvents);
    const fromBuckets = buildActivitySegments(segments, bucketed);

    expect(fromBuckets.map((segment) => segment.key)).toEqual(
      fromRaw.map((segment) => segment.key)
    );
    fromBuckets.forEach((segment, index) => {
      const expected = fromRaw[index];
      expect(segment.inputTokens).toBe(expected?.inputTokens);
      expect(segment.outputTokens).toBe(expected?.outputTokens);
      expect(segment.cacheReadTokens).toBe(expected?.cacheReadTokens);
      expect(segment.cacheWriteTokens).toBe(expected?.cacheWriteTokens);
      expect(segment.costUsd).toBeCloseTo(expected?.costUsd ?? 0, 9);
    });
  });
});
