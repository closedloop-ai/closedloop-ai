import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { withProducerBinBounds } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import {
  hasProducerBinBounds,
  projectSessionTimeline,
} from "@repo/app/agents/lib/session-timeline-projection";
import {
  buildTimelineModelColors,
  buildTimelineStacks,
  TimelineStackGrouping,
} from "@repo/app/agents/lib/session-timeline-stacks";
import type { ActivityMarker } from "@repo/app/shared/components/session-trace/timeline-axis";
import {
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
} from "@repo/app/shared/lib/timeline-column-clock";
import {
  defaultTimelineScale,
  followTimelineWindowStart,
  resolveTimelineScaleGeometry,
} from "@repo/app/shared/lib/timeline-scale";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  costedBins,
  HOUR_MS,
  MINUTE_MS,
  SESSION_START_MS,
} from "./session-timeline-geometry-fixtures";

const TEST_TIMEZONE = "Asia/Kolkata";
const originalTimezone = process.env.TZ;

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

describe("the clock window replaces duration-derived bucketing", () => {
  it("renders exactly 24 columns whatever the source strip's bin count is", () => {
    for (const binCount of [3, 16, 40, 48]) {
      const projected = project({
        buckets: costedBins(binCount),
        scale: TimelineScale.OneHour,
      });
      expect(projected.buckets).toHaveLength(TIMELINE_VISIBLE_COLUMNS);
    }
  });

  it("changes the window the columns cover when the scale changes", () => {
    const buckets = costedBins(24);
    const fiveMinutes = project({ buckets, scale: TimelineScale.FiveMinutes });
    const oneHour = project({ buckets, scale: TimelineScale.OneHour });

    expect(fiveMinutes.windowEndMs - fiveMinutes.windowStartMs).toBe(
      2 * HOUR_MS
    );
    expect(oneHour.windowEndMs - oneHour.windowStartMs).toBe(24 * HOUR_MS);
    expect(oneHour.columnMs).toBeGreaterThan(fiveMinutes.columnMs);
  });

  it("frames columns on the wall clock, not on elapsed time from the session start", () => {
    const startMs = SESSION_START_MS + 37 * MINUTE_MS;
    const hourly = project({
      buckets: costedBins(6),
      scale: TimelineScale.OneHour,
      startMs,
    });
    const hourlyOrigin = new Date(hourly.originMs);
    expect(hourlyOrigin.getMinutes()).toBe(0);
    expect(hourlyOrigin.getSeconds()).toBe(0);
    expect(hourly.originMs).toBeLessThan(startMs);

    const fiveMinutes = project({
      buckets: costedBins(6),
      scale: TimelineScale.FiveMinutes,
      startMs,
    });
    expect(new Date(fiveMinutes.originMs).getMinutes() % 5).toBe(0);
    expect(new Date(fiveMinutes.originMs).getSeconds()).toBe(0);
  });

  it("anchors the 12h scale to local midnight or noon", () => {
    const projected = project({
      buckets: costedBins(6),
      endMs: SESSION_START_MS + 5 * 24 * HOUR_MS,
      scale: TimelineScale.TwelveHours,
      startMs: SESSION_START_MS + 37 * MINUTE_MS,
    });
    const origin = new Date(projected.originMs);
    expect([0, 12]).toContain(origin.getHours());
    expect(origin.getMinutes()).toBe(0);
  });

  it("conserves every in-window dollar and invents none", () => {
    const buckets = costedBins(12);
    const sourceTotal = totalCost(buckets);
    const projected = project({ buckets, scale: TimelineScale.OneHour });
    expect(totalCost(projected.buckets)).toBeCloseTo(sourceTotal, 8);
  });

  it("drops out-of-window cost rather than piling it on the edge column", () => {
    const buckets = costedBins(48);
    const projected = project({
      buckets,
      scale: TimelineScale.FiveMinutes,
      endMs: SESSION_START_MS + 24 * HOUR_MS,
    });
    expect(totalCost(projected.buckets)).toBeLessThan(totalCost(buckets));
    expect(totalCost(projected.buckets)).toBeGreaterThan(0);
  });
});

describe("the scrubber's condition tracks whether the session exceeds the window", () => {
  it("reports no pannable window for a session that fits", () => {
    const projected = project({
      buckets: costedBins(6),
      endMs: SESSION_START_MS + HOUR_MS,
      scale: TimelineScale.FiveMinutes,
    });
    expect(projected.maxWindowStart).toBe(0);
  });

  it("reports a pannable window for a session that does not fit", () => {
    const projected = project({
      buckets: costedBins(40),
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
    });
    expect(projected.totalColumns).toBe(96);
    expect(projected.maxWindowStart).toBe(72);
  });

  it("moves the visible stretch when the window start moves", () => {
    const buckets = costedBins(40);
    const atStart = project({
      buckets,
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
    });
    const panned = project({
      buckets,
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
      windowStart: 24,
    });
    expect(panned.windowStartMs).toBe(atStart.windowEndMs);
  });

  it("clamps a window start past the end instead of rendering past the session", () => {
    const projected = project({
      buckets: costedBins(40),
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
      windowStart: 9999,
    });
    expect(projected.windowStart).toBe(72);
  });
});

describe("the window follows the reader's position", () => {
  it("pans by the minimum needed to bring an off-window position into view", () => {
    expect(
      followTimelineWindowStart({
        activeColumn: 30,
        currentWindowStart: 0,
        maxWindowStart: 72,
      })
    ).toBe(7);
    expect(
      followTimelineWindowStart({
        activeColumn: 2,
        currentWindowStart: 40,
        maxWindowStart: 72,
      })
    ).toBe(2);
  });

  it("leaves the window alone when the position is already visible", () => {
    expect(
      followTimelineWindowStart({
        activeColumn: 45,
        currentWindowStart: 40,
        maxWindowStart: 72,
      })
    ).toBe(40);
  });
});

describe("the default scale is the finest that still shows the whole run", () => {
  it("opens a session on a scale whose 24 columns cover it", () => {
    for (const [durationMinutes, expected] of [
      [30, TimelineScale.FiveMinutes],
      [120, TimelineScale.FiveMinutes],
      [121, TimelineScale.FifteenMinutes],
      [360, TimelineScale.FifteenMinutes],
      [361, TimelineScale.OneHour],
      [1440, TimelineScale.OneHour],
      [1441, TimelineScale.TwelveHours],
    ] as const) {
      const startMs = boundaryStartMs(TimelineScale.TwelveHours);
      expect(
        defaultTimelineScale({
          endMs: startMs + durationMinutes * MINUTE_MS,
          startMs,
        })
      ).toBe(expected);
    }
  });

  it("needs no scrubber at the scale it opened on, for a session that fits", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const endMs = startMs + 300 * MINUTE_MS;
    const geometry = resolveTimelineScaleGeometry({
      endMs,
      scale: defaultTimelineScale({ endMs, startMs }),
      startMs,
    });
    expect(geometry.maxWindowStart).toBe(0);
  });

  it("accounts for the clock-boundary floor for a run that starts mid-column", () => {
    const onBoundaryMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const justPastBoundaryMs = onBoundaryMs + MINUTE_MS;

    expect(
      defaultTimelineScale({
        endMs: onBoundaryMs + 2 * HOUR_MS,
        startMs: onBoundaryMs,
      })
    ).toBe(TimelineScale.FiveMinutes);

    expect(
      resolveTimelineScaleGeometry({
        endMs: justPastBoundaryMs + 2 * HOUR_MS,
        scale: TimelineScale.FiveMinutes,
        startMs: justPastBoundaryMs,
      }).totalColumns
    ).toBe(TIMELINE_VISIBLE_COLUMNS + 1);

    const chosen = defaultTimelineScale({
      endMs: justPastBoundaryMs + 2 * HOUR_MS,
      startMs: justPastBoundaryMs,
    });
    expect(chosen).toBe(TimelineScale.FifteenMinutes);
    expect(
      resolveTimelineScaleGeometry({
        endMs: justPastBoundaryMs + 2 * HOUR_MS,
        scale: chosen,
        startMs: justPastBoundaryMs,
      }).maxWindowStart
    ).toBe(0);
  });
});

describe("the projection cannot invent, delete, or misplace what it re-bins", () => {
  it("conserves event counts when one event is spread across many columns", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const projected = project({
      buckets: [countedBin({ toolStart: 1, total: 1 })],
      endMs: startMs + HOUR_MS,
      scale: TimelineScale.FiveMinutes,
      startMs,
    });

    expect(sumCounts(projected.buckets, "total")).toBe(1);
    expect(sumCounts(projected.buckets, "toolStart")).toBe(1);
    for (const column of projected.buckets) {
      expect(Number.isInteger(column.total)).toBe(true);
      expect(Number.isInteger(column.toolStart)).toBe(true);
    }
  });

  it("does not duplicate a count that lands evenly on a column edge", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const projected = project({
      buckets: [countedBin({ toolStart: 3, total: 1 })],
      endMs: startMs + 10 * MINUTE_MS,
      scale: TimelineScale.FiveMinutes,
      startMs,
    });

    expect(sumCounts(projected.buckets, "total")).toBe(1);
    expect(sumCounts(projected.buckets, "toolStart")).toBe(3);
  });

  it("keeps a marker sitting exactly on the session's end boundary", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const projected = project({
      buckets: costedBins(4),
      endMs: startMs + 2 * HOUR_MS,
      markers: [marker(0), marker(100)],
      scale: TimelineScale.FiveMinutes,
      startMs,
    });

    expect(projected.windowEndMs).toBe(startMs + 2 * HOUR_MS);
    expect(projected.markers).toHaveLength(2);
    expect(projected.markers.at(-1)?.x).toBeCloseTo(100, 10);
  });

  it("still drops a boundary marker that belongs to the next window", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const projected = project({
      buckets: costedBins(4),
      endMs: startMs + 4 * HOUR_MS,
      markers: [marker(50)],
      scale: TimelineScale.FiveMinutes,
      startMs,
    });

    expect(projected.windowEndMs).toBe(startMs + 2 * HOUR_MS);
    expect(projected.markers).toEqual([]);
  });

  it("plots a marker at its own instant rather than at its ordinal rank", () => {
    const startMs = boundaryStartMs(TimelineScale.FiveMinutes);
    const oneMinuteIn = startMs + MINUTE_MS;
    const projected = project({
      buckets: costedBins(4),
      endMs: startMs + 2 * HOUR_MS,
      markers: [{ ...marker(50), atMs: oneMinuteIn }],
      scale: TimelineScale.FiveMinutes,
      startMs,
    });

    expect(projected.markers[0]?.x).toBeCloseTo((1 / 120) * 100, 10);
  });
});

describe("each Group by dimension re-cuts the same bar", () => {
  const buckets = multiModelBins();
  const projected = project({
    buckets,
    scale: TimelineScale.OneHour,
  });
  const modelColors = buildTimelineModelColors(buckets);
  const stacksFor = (grouping: TimelineStackGrouping) =>
    buildTimelineStacks({
      buckets: projected.buckets,
      grouping,
      modelColors,
      ownerLabel: "Ada Lovelace",
    });

  it("keeps every column's total identical across all three groupings", () => {
    const byGrouping = Object.values(TimelineStackGrouping).map((grouping) =>
      stacksFor(grouping).map(sumSegments)
    );
    const columnTotals = projected.buckets.map(
      (bucket) => bucket.cIn + bucket.cOut + bucket.cCache
    );
    expect(columnTotals.filter((total) => total > 0).length).toBeGreaterThan(0);
    for (const totals of byGrouping) {
      for (const [index, total] of totals.entries()) {
        expect(total).toBeCloseTo(columnTotals[index], 8);
      }
    }
  });

  it("cuts by token type into cache, output and input", () => {
    const priced = firstPricedStack(stacksFor(TimelineStackGrouping.TokenType));
    expect(priced.map((segment) => segment.key)).toEqual([
      "cache",
      "output",
      "input",
    ]);
  });

  it("cuts by model into one segment per model that spent", () => {
    const priced = firstPricedStack(stacksFor(TimelineStackGrouping.Model));
    expect(priced.map((segment) => segment.label)).toEqual([
      "claude-opus-5",
      "gpt-5.5",
    ]);
    expect(new Set(priced.map((segment) => segment.colorVar)).size).toBe(2);
  });

  it("cuts by owner into one segment carrying the whole column", () => {
    const priced = firstPricedStack(stacksFor(TimelineStackGrouping.Owner));
    expect(priced).toHaveLength(1);
    expect(priced[0].label).toBe("Ada Lovelace");
  });

  it("produces genuinely different cuts, not the same list relabelled", () => {
    const keysByGrouping = Object.values(TimelineStackGrouping).map(
      (grouping) =>
        firstPricedStack(stacksFor(grouping))
          .map((segment) => segment.key)
          .join("|")
    );
    expect(new Set(keysByGrouping).size).toBe(keysByGrouping.length);
  });
});

describe("degenerate and hostile inputs degrade instead of lying", () => {
  it("keeps every dollar on a zero-span window", () => {
    const buckets = costedBins(40);
    const projected = project({
      buckets,
      endMs: SESSION_START_MS,
      scale: TimelineScale.FiveMinutes,
    });
    expect(totalCost(projected.buckets)).toBeCloseTo(totalCost(buckets), 8);
  });

  it("spreads a single source bin across the columns it covers", () => {
    const buckets = costedBins(1);
    const projected = project({
      buckets,
      endMs: SESSION_START_MS + 2 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
    });
    expect(totalCost(projected.buckets)).toBeCloseTo(totalCost(buckets), 8);
    expect(
      projected.buckets.filter(
        (bucket) => bucket.cIn + bucket.cOut + bucket.cCache > 0
      ).length
    ).toBeGreaterThan(1);
  });

  it("renders an empty window rather than throwing on an empty strip", () => {
    const projected = project({ buckets: [], scale: TimelineScale.OneHour });
    expect(projected.buckets).toHaveLength(TIMELINE_VISIBLE_COLUMNS);
    expect(totalCost(projected.buckets)).toBe(0);
  });

  it("treats a non-finite window start as the beginning", () => {
    const projected = project({
      buckets: costedBins(40),
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      scale: TimelineScale.FiveMinutes,
      windowStart: Number.NaN,
    });
    expect(projected.windowStart).toBe(0);
  });

  it("draws one column for a clock-skewed session instead of an empty strip", () => {
    const geometry = resolveTimelineScaleGeometry({
      endMs: SESSION_START_MS - HOUR_MS,
      scale: TimelineScale.OneHour,
      startMs: SESSION_START_MS,
    });
    expect(geometry.totalColumns).toBe(1);
    expect(geometry.maxWindowStart).toBe(0);
  });

  it("drops a marker whose position is not a finite number", () => {
    const projected = project({
      buckets: costedBins(6),
      markers: [marker(Number.NaN)],
      scale: TimelineScale.OneHour,
    });
    expect(projected.markers).toHaveLength(0);
  });
});

describe("wire-supplied keys cannot poison the projection", () => {
  it("keeps a model literally named __proto__ out of the prototype chain", () => {
    const hostile: ActivityBucket[] = [
      {
        byModel: JSON.parse('{"__proto__":{"cCache":0.5,"cIn":1,"cOut":0.5}}'),
        cCache: 0.5,
        cIn: 1,
        cOut: 0.5,
        key: "hostile-0",
        label: "hostile",
        tl0: 0,
        toolStart: 1,
        total: 2,
      },
    ];
    const projected = project({
      buckets: hostile,
      scale: TimelineScale.OneHour,
    });
    const priced = projected.buckets.find(
      (bucket) => bucket.cIn + bucket.cOut + bucket.cCache > 0
    );
    expect(priced).toBeDefined();
    expect(Object.keys(priced?.byModel ?? {})).toContain("__proto__");
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});

describe("markers are re-anchored to the window, not clamped into it", () => {
  it("drops a marker that falls outside the visible window", () => {
    const projected = project({
      buckets: costedBins(40),
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      markers: [marker(99)],
      scale: TimelineScale.FiveMinutes,
    });
    expect(projected.markers).toHaveLength(0);
  });

  it("re-anchors an in-window marker to its position within the window", () => {
    const projected = project({
      buckets: costedBins(40),
      endMs: SESSION_START_MS + 8 * HOUR_MS,
      markers: [marker(12.5)],
      scale: TimelineScale.FiveMinutes,
    });
    expect(projected.markers).toHaveLength(1);
    expect(projected.markers[0].x).toBeCloseTo(50, 6);
  });
});

describe("a strip may only be projected when its bins state their own clock", () => {
  const window = {
    endMs: SESSION_START_MS + 20 * HOUR_MS,
    startMs: SESSION_START_MS,
  };

  it("admits a strip whose every bin carries producer bounds", () => {
    expect(
      hasProducerBinBounds(withProducerBinBounds(costedBins(40), window))
    ).toBe(true);
  });

  it("refuses a strip persisted before producers carried bounds", () => {
    expect(hasProducerBinBounds(costedBins(40))).toBe(false);
  });

  it("refuses a strip where only some bins carry bounds", () => {
    const bounded = withProducerBinBounds(costedBins(4), window);
    expect(
      hasProducerBinBounds([...bounded.slice(0, 3), costedBins(1)[0]])
    ).toBe(false);
  });

  it("refuses a bin whose bounds arrived non-finite off the wire", () => {
    const [bin] = withProducerBinBounds(costedBins(1), window);
    expect(hasProducerBinBounds([{ ...bin, binEndMs: Number.NaN }])).toBe(
      false
    );
  });

  it("refuses a bin whose bounds arrived reversed", () => {
    const [bin] = withProducerBinBounds(costedBins(1), window);
    expect(
      hasProducerBinBounds([
        { ...bin, binEndMs: window.startMs, binStartMs: window.endMs },
      ])
    ).toBe(false);
  });

  it("refuses a bin whose bounds arrived zero-width", () => {
    const [bin] = withProducerBinBounds(costedBins(1), window);
    expect(
      hasProducerBinBounds([
        { ...bin, binEndMs: window.startMs, binStartMs: window.startMs },
      ])
    ).toBe(false);
  });

  it("refuses an empty strip rather than answering vacuously", () => {
    expect(hasProducerBinBounds([])).toBe(false);
  });
});

function project({
  buckets,
  endMs,
  markers = [],
  scale,
  startMs = SESSION_START_MS,
  windowStart = 0,
}: {
  buckets: ActivityBucket[];
  endMs?: number;
  markers?: ActivityMarker[];
  scale: TimelineScale;
  startMs?: number;
  windowStart?: number;
}) {
  const sourceEndMs = endMs ?? startMs + buckets.length * 30 * MINUTE_MS;
  return projectSessionTimeline({
    limitDotEvents: [],
    markers,
    scale,
    source: {
      buckets: withProducerBinBounds(buckets, { endMs: sourceEndMs, startMs }),
      endMs: sourceEndMs,
      startMs,
    },
    windowStart,
  });
}

function multiModelBins(): ActivityBucket[] {
  return Array.from({ length: 8 }, (_, index) => ({
    byModel: {
      "claude-opus-5": { cCache: 0.1, cIn: 0.4, cOut: 0.2 },
      "gpt-5.5": { cCache: 0.4, cIn: 0.6, cOut: 0.3 },
    },
    cCache: 0.5,
    cIn: 1,
    cOut: 0.5,
    key: `multi-${index}`,
    label: `multi ${index}`,
    tl0: index,
    toolStart: 1,
    total: 2,
  }));
}

function marker(x: number): ActivityMarker {
  return { kind: "commit", label: "commit", t: "9:00", tl: 0, x };
}

function boundaryStartMs(scale: TimelineScale): number {
  return resolveTimelineScaleGeometry({
    endMs: SESSION_START_MS,
    scale,
    startMs: SESSION_START_MS,
  }).originMs;
}

function countedBin({
  toolStart,
  total,
}: {
  toolStart: number;
  total: number;
}): ActivityBucket {
  return {
    byModel: {},
    cCache: 0,
    cIn: 0,
    cOut: 0,
    key: "counted-0",
    label: "counted 0",
    tl0: 0,
    toolStart,
    total,
  };
}

function sumCounts(
  buckets: readonly ActivityBucket[],
  field: "toolStart" | "total"
): number {
  return buckets.reduce((sum, bucket) => sum + bucket[field], 0);
}

function totalCost(buckets: readonly ActivityBucket[]): number {
  return buckets.reduce(
    (sum, bucket) => sum + bucket.cIn + bucket.cOut + bucket.cCache,
    0
  );
}

function sumSegments(segments: readonly { value: number }[]): number {
  return segments.reduce((sum, segment) => sum + segment.value, 0);
}

function firstPricedStack<T extends { value: number }>(stacks: T[][]): T[] {
  const priced = stacks.find((segments) => segments.length > 0);
  if (!priced) {
    throw new Error("fixture produced no priced column to stack");
  }
  return priced;
}
