import type {
  ActivityBucket,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { withProducerBinBounds } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { useSessionTimelineScale } from "@repo/app/agents/hooks/use-session-timeline-scale";
import { computeActiveTraceRow } from "@repo/app/shared/lib/active-trace-row";
import {
  alignBucketRowsToTranscript,
  buildTraceRowInstants,
} from "@repo/app/shared/lib/session-trace/timeline-geometry";
import {
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  recentreWindowStartForScale,
  resolveTimelineScaleGeometry,
} from "@repo/app/shared/lib/timeline-scale";
import { act, renderHook } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const TEST_TIMEZONE = "Asia/Kolkata";
const originalTimezone = process.env.TZ;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const SESSION_START_MS = Date.UTC(2026, 5, 10, 9, 0, 0);
const SESSION_END_MS = SESSION_START_MS + 20 * 24 * HOUR_MS;

beforeAll(() => {
  process.env.TZ = TEST_TIMEZONE;
});

afterAll(() => {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
});

describe("a scrubbed position survives a scale change", () => {
  it("carries the position across as an instant, not as a column index", () => {
    const { result } = renderHook(() => useTimelineScale());

    const openingTotal = result.current.scrubber?.totalColumns ?? 0;
    expect(openingTotal).toBeGreaterThan(TIMELINE_VISIBLE_COLUMNS);
    act(() => result.current.scrubber?.onPositionChange(openingTotal - 1));
    const scrubbedInstant = instantOf(
      result.current.scrubber?.position ?? 0,
      TimelineScale.TwelveHours
    );

    act(() => result.current.controls?.setScale(TimelineScale.FiveMinutes));

    const nextPosition = result.current.scrubber?.position ?? 0;
    const nextInstant = instantOf(nextPosition, TimelineScale.FiveMinutes);
    expect(Math.abs(nextInstant - scrubbedInstant)).toBeLessThanOrEqual(
      12 * HOUR_MS
    );
    expect(nextPosition).toBeGreaterThan(1000);
  });

  it("never hands the slider a position past its own maximum", () => {
    const { result } = renderHook(() => useTimelineScale());

    act(() => result.current.controls?.setScale(TimelineScale.FiveMinutes));
    const fineTotal = result.current.scrubber?.totalColumns ?? 0;
    act(() => result.current.scrubber?.onPositionChange(fineTotal - 1));
    act(() => result.current.controls?.setScale(TimelineScale.TwelveHours));

    const { position = 0, totalColumns = 0 } = result.current.scrubber ?? {};
    expect(position).toBeLessThanOrEqual(totalColumns - 1);
    expect(position).toBeGreaterThanOrEqual(0);
    expect(result.current.herePercent).not.toBeNull();
  });

  it("keeps the marker and the thumb on the same column", () => {
    const { result } = renderHook(() => useTimelineScale());
    act(() => result.current.scrubber?.onPositionChange(20));

    const position = result.current.scrubber?.position ?? -1;
    expect(position).toBe(20);
    expect(result.current.herePercent).not.toBeNull();
  });
});

describe("the axis always describes the window that is drawn", () => {
  it("names the window even when the session fits inside it", () => {
    const { result } = renderHook(() =>
      useTimelineScale({ endMs: SESSION_START_MS + 3 * HOUR_MS })
    );
    expect(result.current.scrubber).toBeNull();
    expect(result.current.windowedAxis).not.toBeNull();
    expect(result.current.windowedAxis?.span.first).not.toBe("");
    expect(result.current.windowedAxis?.span.last).not.toBe("");
  });
});

describe("the strip passes through when it cannot be honestly projected", () => {
  it("passes the caller's own bars straight back when no window resolved", () => {
    const buckets = costedBins(40);
    const { result } = renderHook(() =>
      useSessionTimelineScale({
        activeRow: null,
        activeRowMs: null,
        buckets,
        limitDotEvents: [],
        markers: [],
        ownerLabel: "Ada Lovelace",
        sourceWindow: null,
      })
    );
    expect(result.current.columns).toBe(buckets);
    expect(result.current.controls).toBeNull();
    expect(result.current.scrubber).toBeNull();
    expect(result.current.stacks).toBeNull();
    expect(result.current.windowedAxis).toBeNull();
  });

  it("projects onto controls once a window IS available", () => {
    const buckets = costedBins(40);
    const { result } = renderHook(() =>
      useSessionTimelineScale({
        activeRow: null,
        activeRowMs: null,
        buckets,
        limitDotEvents: [],
        markers: [],
        ownerLabel: "Ada Lovelace",
        sourceWindow: { endMs: SESSION_END_MS, startMs: SESSION_START_MS },
      })
    );
    expect(result.current.columns).not.toBe(buckets);
    expect(result.current.controls).not.toBeNull();
    expect(result.current.stacks).not.toBeNull();
  });

  it("stays on the ordinal strip when the bins carry no producer bounds", () => {
    const buckets = unboundedBins(40);
    const { result } = renderHook(() =>
      useSessionTimelineScale({
        activeRow: null,
        activeRowMs: null,
        buckets,
        limitDotEvents: [],
        markers: [],
        ownerLabel: "Ada Lovelace",
        sourceWindow: { endMs: SESSION_END_MS, startMs: SESSION_START_MS },
      })
    );
    expect(result.current.columns).toBe(buckets);
    expect(result.current.controls).toBeNull();
    expect(result.current.scrubber).toBeNull();
    expect(result.current.stacks).toBeNull();
    expect(result.current.subColumnSource).toBe(false);
  });

  it("refuses the projection when only SOME bins carry bounds", () => {
    const bounded = costedBins(40);
    const buckets = bounded.map((bucket, index) =>
      index < 20
        ? bucket
        : { ...bucket, binEndMs: undefined, binStartMs: undefined }
    );
    const { result } = renderHook(() =>
      useSessionTimelineScale({
        activeRow: null,
        activeRowMs: null,
        buckets,
        limitDotEvents: [],
        markers: [],
        ownerLabel: "Ada Lovelace",
        sourceWindow: { endMs: SESSION_END_MS, startMs: SESSION_START_MS },
      })
    );
    expect(result.current.columns).toBe(buckets);
    expect(result.current.controls).toBeNull();
  });
});

describe("the reader is told when a scale is finer than what was measured", () => {
  it("reports interpolation at a scale below the producer's bin width", () => {
    const { result } = renderHook(() => useTimelineScale());
    act(() => result.current.controls?.setScale(TimelineScale.FiveMinutes));

    expect(result.current.subColumnSource).toBe(true);
  });

  it("reports none at a scale at or above the producer's bin width", () => {
    const { result } = renderHook(() => useTimelineScale());
    act(() => result.current.controls?.setScale(TimelineScale.TwelveHours));

    expect(result.current.subColumnSource).toBe(false);
  });
});

describe("re-centring on a scale change preserves the centred instant", () => {
  it("keeps the same stretch of time in view when zooming in", () => {
    const coarse = resolveTimelineScaleGeometry({
      endMs: SESSION_END_MS,
      scale: TimelineScale.TwelveHours,
      startMs: SESSION_START_MS,
    });
    const midpointMs =
      coarse.originMs + (10 + TIMELINE_VISIBLE_COLUMNS / 2) * coarse.columnMs;

    const nextStart = recentreWindowStartForScale({
      endMs: SESSION_END_MS,
      nextScale: TimelineScale.OneHour,
      startMs: SESSION_START_MS,
      visibleMidpointMs: midpointMs,
    });

    const fine = resolveTimelineScaleGeometry({
      endMs: SESSION_END_MS,
      scale: TimelineScale.OneHour,
      startMs: SESSION_START_MS,
    });
    const nextMidpointMs =
      fine.originMs +
      (nextStart + TIMELINE_VISIBLE_COLUMNS / 2) * fine.columnMs;
    expect(Math.abs(nextMidpointMs - midpointMs)).toBeLessThanOrEqual(
      fine.columnMs
    );
    expect(nextStart).toBeGreaterThan(0);
  });

  it("clamps rather than scrolling past the end of the session", () => {
    const nextStart = recentreWindowStartForScale({
      endMs: SESSION_END_MS,
      nextScale: TimelineScale.TwelveHours,
      startMs: SESSION_START_MS,
      visibleMidpointMs: SESSION_END_MS + 400 * 24 * HOUR_MS,
    });
    const geometry = resolveTimelineScaleGeometry({
      endMs: SESSION_END_MS,
      scale: TimelineScale.TwelveHours,
      startMs: SESSION_START_MS,
    });
    expect(nextStart).toBe(geometry.maxWindowStart);
  });
});

function useTimelineScale({ endMs = SESSION_END_MS }: { endMs?: number } = {}) {
  return useSessionTimelineScale({
    activeRow: null,
    activeRowMs: null,
    buckets: costedBins(40, endMs),
    limitDotEvents: [],
    markers: [],
    ownerLabel: "Ada Lovelace",
    sourceWindow: { endMs, startMs: SESSION_START_MS },
  });
}

function instantOf(column: number, scale: TimelineScale): number {
  const geometry = resolveTimelineScaleGeometry({
    endMs: SESSION_END_MS,
    scale,
    startMs: SESSION_START_MS,
  });
  return geometry.originMs + (column + 0.5) * geometry.columnMs;
}

function unboundedBins(count: number): ActivityBucket[] {
  return Array.from({ length: count }, (_, index) => ({
    byModel: { "gpt-5.5": { cCache: 0.5, cIn: 1, cOut: 0.5 } },
    cCache: 0.5,
    cIn: 1,
    cOut: 0.5,
    key: `bin-${index}`,
    label: `bin ${index}`,
    tl0: index,
    toolStart: 1,
    total: 2,
  }));
}

function costedBins(
  count: number,
  endMs: number = SESSION_END_MS
): ActivityBucket[] {
  return withProducerBinBounds(unboundedBins(count), {
    endMs,
    startMs: SESSION_START_MS,
  });
}

const DAY_MS = 24 * HOUR_MS;
const SESSION_DAYS = 20;
const SUB_SESSION_BIN_COUNT = 40;
const SUB_SESSION_ROW = 900;
const SUB_SESSION_DAY = 4;
const SUB_SESSION_MS =
  SESSION_START_MS + SUB_SESSION_DAY * DAY_MS + 13 * HOUR_MS;
const TRACE_ROW_HEIGHT_PX = 100;
const AGENT_ACTOR = {
  color: "var(--chart-1)",
  human: null,
  name: "gpt-5.5",
  sessionId: "session-7115",
};
const HUMAN_ACTOR = {
  color: "hsl(210 65% 45%)",
  human: "Ada Lovelace",
  name: null,
  sessionId: "session-7115",
};

describe("a forward scroll across a sub-session boundary", () => {
  it("never moves the scrubber thumb backward", () => {
    const turnItems = subSessionTranscript();
    const rows = scrollDownThrough(turnItems.map(getTurnRow));

    expect(rows).toContain(SUB_SESSION_ROW);
    expect(isAscending(rows)).toBe(false);

    const instants = buildTraceRowInstants(turnItems);
    const buckets = alignBucketRowsToTranscript(
      costedBins(SUB_SESSION_BIN_COUNT),
      { turnItems },
      { endMs: SESSION_END_MS, startMs: SESSION_START_MS }
    );
    expect(buckets.map((bucket) => bucket.tl0)).toContain(SUB_SESSION_ROW);

    const { result, rerender } = renderHook(
      ({ row }: { row: number }) =>
        useSessionTimelineScale({
          activeRow: row,
          activeRowMs: instants.get(row) ?? null,
          buckets,
          limitDotEvents: [],
          markers: [],
          ownerLabel: "Ada Lovelace",
          sourceWindow: { endMs: SESSION_END_MS, startMs: SESSION_START_MS },
        }),
      { initialProps: { row: rows[0] } }
    );

    const positions: number[] = [];
    for (const row of rows) {
      rerender({ row });
      positions.push(result.current.scrubber?.position ?? -1);
    }

    expect(Math.min(...positions)).toBeGreaterThanOrEqual(0);
    expect(positions).toEqual([...positions].sort(byAscending));
    expect(positions.at(-1)).toBeGreaterThan(positions[0]);
  });
});

function subSessionTranscript(): TurnItem[] {
  const items: TurnItem[] = [];
  for (let day = 0; day < SESSION_DAYS; day += 1) {
    const ms = SESSION_START_MS + day * DAY_MS;
    items.push(isHumanTurnDay(day) ? promptTurn(day, ms) : sayTurn(day, ms));
    if (day === SUB_SESSION_DAY) {
      items.push(subagentTurn(SUB_SESSION_ROW, SUB_SESSION_MS));
    }
  }
  return items;
}

function isHumanTurnDay(day: number): boolean {
  return day <= SUB_SESSION_DAY ? day % 2 === 0 : day % 2 === 1;
}

function promptTurn(row: number, ms: number): TurnItem {
  return {
    actor: HUMAN_ACTOR,
    cum: 0,
    t: new Date(ms).toISOString(),
    text: `turn ${row}`,
    tMs: ms,
    type: "prompt",
    _row: row,
  };
}

function sayTurn(row: number, ms: number): TurnItem {
  return {
    actor: AGENT_ACTOR,
    cum: 0,
    t: new Date(ms).toISOString(),
    text: `turn ${row}`,
    tMs: ms,
    type: "say",
    _row: row,
  };
}

function subagentTurn(row: number, ms: number): TurnItem {
  return {
    actor: AGENT_ACTOR,
    body: [],
    cost: null,
    cum: 0,
    duration: null,
    model: null,
    status: "completed",
    sub: "explore",
    subagentType: "explore",
    t: new Date(ms).toISOString(),
    tMs: ms,
    tokens: null,
    type: "subagent",
    _row: row,
  };
}

function getTurnRow(item: TurnItem): number {
  return "_row" in item ? item._row : -1;
}

function scrollDownThrough(renderedRows: readonly number[]): number[] {
  const scroller = document.createElement("div");
  scroller.getBoundingClientRect = rectAt(0);
  const nodes = renderedRows.map((row, index) => {
    const node = document.createElement("div");
    node.setAttribute("data-row", String(row));
    scroller.append(node);
    return { index, node };
  });

  const walked: number[] = [];
  for (let step = 0; step < renderedRows.length; step += 1) {
    const scrollTop = step * TRACE_ROW_HEIGHT_PX;
    for (const { index, node } of nodes) {
      node.getBoundingClientRect = rectAt(
        index * TRACE_ROW_HEIGHT_PX - scrollTop
      );
    }
    const row = computeActiveTraceRow({ scroller });
    if (row != null) {
      walked.push(row);
    }
  }
  return walked;
}

function rectAt(top: number): () => DOMRect {
  return () => new DOMRect(0, top, TRACE_ROW_HEIGHT_PX, TRACE_ROW_HEIGHT_PX);
}

function isAscending(values: readonly number[]): boolean {
  return values.every(
    (value, index) => index === 0 || value >= values[index - 1]
  );
}

function byAscending(left: number, right: number): number {
  return left - right;
}
