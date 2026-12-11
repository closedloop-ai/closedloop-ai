import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { withProducerBinBounds } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import {
  projectSessionTimeline,
  type TimelineSourceStrip,
} from "@repo/app/agents/lib/session-timeline-projection";
import {
  resolveTimelineColumnIndex,
  resolveTimelineWindowEdges,
  SCALE_MINUTES,
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
  timelineColumnStartMs,
} from "@repo/app/shared/lib/timeline-column-clock";
import { resolveTimelineScaleGeometry } from "@repo/app/shared/lib/timeline-scale";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const EASTERN = "America/New_York";
const KOLKATA = "Asia/Kolkata";
const LORD_HOWE = "Australia/Lord_Howe";

const originalTimezone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = EASTERN;
});

afterAll(() => {
  restoreTimezone();
});

describe("12h columns across a DST transition", () => {
  it("puts the boundary after a spring-forward column on local noon, 11 real hours on", () => {
    const startMs = new Date(2026, 2, 8, 0, 30).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + 3 * DAY_MS,
      scale: TimelineScale.TwelveHours,
      startMs,
    });

    expect(new Date(geometry.originMs).getHours()).toBe(0);

    const nextBoundaryMs = timelineColumnStartMs({
      columnIndex: 1,
      originMs: geometry.originMs,
      scale: TimelineScale.TwelveHours,
    });

    expect(new Date(nextBoundaryMs).getHours()).toBe(12);
    expect(nextBoundaryMs - geometry.originMs).toBe(11 * HOUR_MS);
  });

  it("puts the boundary after a fall-back column on local noon, 13 real hours on", () => {
    const startMs = new Date(2026, 10, 1, 0, 30).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + 3 * DAY_MS,
      scale: TimelineScale.TwelveHours,
      startMs,
    });

    const nextBoundaryMs = timelineColumnStartMs({
      columnIndex: 1,
      originMs: geometry.originMs,
      scale: TimelineScale.TwelveHours,
    });

    expect(new Date(nextBoundaryMs).getHours()).toBe(12);
    expect(nextBoundaryMs - geometry.originMs).toBe(13 * HOUR_MS);
  });

  it("keeps every visible boundary on a local half-day across the transition", () => {
    const startMs = new Date(2026, 2, 6, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + 12 * DAY_MS,
      scale: TimelineScale.TwelveHours,
      startMs,
    });
    const edges = resolveTimelineWindowEdges({
      originMs: geometry.originMs,
      scale: TimelineScale.TwelveHours,
      windowStart: 0,
    });

    expect(edges).toHaveLength(TIMELINE_VISIBLE_COLUMNS + 1);
    for (const edgeMs of edges) {
      const local = new Date(edgeMs);
      expect([0, 12]).toContain(local.getHours());
      expect(local.getMinutes()).toBe(0);
    }
    expect(edges.at(-1)).toBeDefined();
    expect((edges.at(-1) as number) - edges[0]).toBe(12 * DAY_MS - HOUR_MS);
  });

  it("counts the columns a DST-crossing session needs by the clock, not by division", () => {
    const startMs = new Date(2026, 2, 8, 0, 0).getTime();
    const endMs = new Date(2026, 2, 9, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs,
      scale: TimelineScale.TwelveHours,
      startMs,
    });

    expect(endMs - startMs).toBe(23 * HOUR_MS);
    expect(geometry.totalColumns).toBe(2);
  });

  it("round-trips an instant inside the short column back to its own column", () => {
    const startMs = new Date(2026, 2, 8, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + 4 * DAY_MS,
      scale: TimelineScale.TwelveHours,
      startMs,
    });

    for (const columnIndex of [0, 1, 2, 3, 4]) {
      const columnStartMs = timelineColumnStartMs({
        columnIndex,
        originMs: geometry.originMs,
        scale: TimelineScale.TwelveHours,
      });
      expect(
        resolveTimelineColumnIndex({
          instantMs: columnStartMs,
          originMs: geometry.originMs,
          scale: TimelineScale.TwelveHours,
        })
      ).toBe(columnIndex);
      expect(
        resolveTimelineColumnIndex({
          instantMs: columnStartMs + 60_000,
          originMs: geometry.originMs,
          scale: TimelineScale.TwelveHours,
        })
      ).toBe(columnIndex);
    }
  });
});

describe("the 12h estimate walk survives spans and inputs it cannot reconcile", () => {
  it("stays exact over a decade, because offset drift does not accumulate", () => {
    const startMs = new Date(2020, 0, 1, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: new Date(2030, 0, 1, 0, 0).getTime(),
      scale: TimelineScale.TwelveHours,
      startMs,
    });

    for (const columnIndex of [0, 7300, geometry.totalColumns - 1]) {
      const boundaryMs = timelineColumnStartMs({
        columnIndex,
        originMs: geometry.originMs,
        scale: TimelineScale.TwelveHours,
      });
      expect([0, 12]).toContain(new Date(boundaryMs).getHours());
      expect(
        resolveTimelineColumnIndex({
          instantMs: boundaryMs,
          originMs: geometry.originMs,
          scale: TimelineScale.TwelveHours,
        })
      ).toBe(columnIndex);
    }
  });

  it("returns a usable column rather than hanging on non-finite input", () => {
    const originMs = new Date(2026, 2, 8, 0, 0).getTime();
    for (const instantMs of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const index = resolveTimelineColumnIndex({
        instantMs,
        originMs,
        scale: TimelineScale.TwelveHours,
      });
      expect(Number.isNaN(index)).toBe(false);
      expect(typeof index).toBe("number");
    }
  });

  it("still draws one column for a non-finite session end", () => {
    const startMs = new Date(2026, 2, 8, 0, 0).getTime();
    for (const endMs of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const geometry = resolveTimelineScaleGeometry({
        endMs,
        scale: TimelineScale.TwelveHours,
        startMs,
      });
      expect(geometry.totalColumns).toBeGreaterThanOrEqual(1);
      expect(Number.isNaN(geometry.totalColumns)).toBe(false);
    }
  });
});

describe("1h columns across a DST transition", () => {
  it("keeps every boundary on the local hour and strictly increasing", () => {
    const startMs = new Date(2026, 2, 8, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + DAY_MS,
      scale: TimelineScale.OneHour,
      startMs,
    });
    const edges = resolveTimelineWindowEdges({
      originMs: geometry.originMs,
      scale: TimelineScale.OneHour,
      windowStart: 0,
    });

    for (const [index, edgeMs] of edges.entries()) {
      expect(new Date(edgeMs).getMinutes()).toBe(0);
      const previousMs = edges[index - 1];
      if (previousMs != null) {
        expect(edgeMs).toBeGreaterThan(previousMs);
        expect(edgeMs - previousMs).toBe(HOUR_MS);
      }
    }
    const localHours = edges.map((edgeMs) => new Date(edgeMs).getHours());
    expect(localHours).toContain(1);
    expect(localHours).toContain(3);
    expect(localHours.slice(0, 4)).toEqual([0, 1, 3, 4]);
  });
});

describe("the projected strip across a DST transition", () => {
  it("labels its columns on the local half-day and conserves in-window cost", () => {
    const startMs = new Date(2026, 2, 7, 0, 0).getTime();
    const endMs = startMs + 4 * DAY_MS;
    const source: TimelineSourceStrip = {
      buckets: withProducerBinBounds(
        Array.from({ length: 8 }, () => createSourceBucket(1)),
        { endMs, startMs }
      ),
      endMs,
      startMs,
    };

    const projection = projectSessionTimeline({
      limitDotEvents: [],
      markers: [],
      scale: TimelineScale.TwelveHours,
      source,
      windowStart: 0,
    });

    expect(projection.buckets).toHaveLength(TIMELINE_VISIBLE_COLUMNS);
    const edges = resolveTimelineWindowEdges({
      originMs: projection.originMs,
      scale: TimelineScale.TwelveHours,
      windowStart: projection.windowStart,
    });
    for (const [index, bucket] of projection.buckets.entries()) {
      const columnStartMs = edges[index] as number;
      expect(bucket.key).toBe(`${TimelineScale.TwelveHours}-${columnStartMs}`);
      expect([0, 12]).toContain(new Date(columnStartMs).getHours());
    }

    const projectedCost = projection.buckets.reduce(
      (sum, bucket) => sum + bucket.cIn + bucket.cOut + bucket.cCache,
      0
    );
    expect(projectedCost).toBeCloseTo(8 * 3, 6);
  });
});

describe("the axis is anchored to the VIEWER's timezone (AC4)", () => {
  it("frames the same instants on each viewer's own clock", () => {
    const startMs = Date.UTC(2026, 5, 15, 14, 0);
    const endMs = startMs + 6 * HOUR_MS;

    process.env.TZ = EASTERN;
    const eastern = resolveTimelineScaleGeometry({
      endMs,
      scale: TimelineScale.OneHour,
      startMs,
    });
    const easternHour = new Date(eastern.originMs).getHours();

    process.env.TZ = KOLKATA;
    const kolkata = resolveTimelineScaleGeometry({
      endMs,
      scale: TimelineScale.OneHour,
      startMs,
    });
    const kolkataHour = new Date(kolkata.originMs).getHours();

    process.env.TZ = EASTERN;

    expect(eastern.originMs).not.toBe(kolkata.originMs);
    expect(easternHour).toBe(10);
    expect(kolkataHour).toBe(19);
    expect(new Date(kolkata.originMs).getMinutes()).toBe(30);
    expect(new Date(eastern.originMs).getMinutes()).toBe(0);
  });
});

describe("1h columns across a FRACTIONAL DST transition", () => {
  beforeAll(() => {
    process.env.TZ = LORD_HOWE;
  });

  afterAll(() => {
    process.env.TZ = EASTERN;
  });

  it("puts every boundary after a half-hour spring-forward back on the local hour", () => {
    const startMs = new Date(2026, 9, 4, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + DAY_MS,
      scale: TimelineScale.OneHour,
      startMs,
    });
    const edges = resolveTimelineWindowEdges({
      originMs: geometry.originMs,
      scale: TimelineScale.OneHour,
      windowStart: 0,
    });

    const offGrid = edges.filter(
      (edgeMs) => new Date(edgeMs).getMinutes() !== 0
    );
    expect(offGrid).toHaveLength(1);
    expect(new Date(offGrid[0]).getHours()).toBe(2);
    expect(new Date(offGrid[0]).getMinutes()).toBe(30);
    const afterTransition = edges.filter((edgeMs) => edgeMs > offGrid[0]);
    expect(afterTransition.length).toBeGreaterThan(0);
    for (const edgeMs of afterTransition) {
      expect(new Date(edgeMs).getMinutes()).toBe(0);
    }
  });

  it("keeps boundaries strictly increasing through both fractional transitions", () => {
    for (const [year, month, day] of [
      [2026, 9, 4],
      [2026, 3, 5],
    ] as const) {
      const startMs = new Date(year, month, day, 0, 0).getTime();
      const geometry = resolveTimelineScaleGeometry({
        endMs: startMs + DAY_MS,
        scale: TimelineScale.OneHour,
        startMs,
      });
      const edges = resolveTimelineWindowEdges({
        originMs: geometry.originMs,
        scale: TimelineScale.OneHour,
        windowStart: 0,
      });

      for (let index = 1; index < edges.length; index += 1) {
        expect(edges[index]).toBeGreaterThan(edges[index - 1]);
      }
    }
  });

  it("round-trips an instant in the narrowed transition column back to that column", () => {
    const startMs = new Date(2026, 9, 4, 0, 0).getTime();
    const geometry = resolveTimelineScaleGeometry({
      endMs: startMs + DAY_MS,
      scale: TimelineScale.OneHour,
      startMs,
    });

    for (let columnIndex = 0; columnIndex < 6; columnIndex += 1) {
      const columnStartMs = timelineColumnStartMs({
        columnIndex,
        originMs: geometry.originMs,
        scale: TimelineScale.OneHour,
      });
      expect(
        resolveTimelineColumnIndex({
          instantMs: columnStartMs,
          originMs: geometry.originMs,
          scale: TimelineScale.OneHour,
        })
      ).toBe(columnIndex);
      expect(
        resolveTimelineColumnIndex({
          instantMs: columnStartMs + 60_000,
          originMs: geometry.originMs,
          scale: TimelineScale.OneHour,
        })
      ).toBe(columnIndex);
    }
  });

  it("leaves the finer scales alone, because 30 minutes divides them exactly", () => {
    const startMs = new Date(2026, 9, 4, 0, 0).getTime();

    for (const scale of [
      TimelineScale.FiveMinutes,
      TimelineScale.FifteenMinutes,
    ]) {
      const geometry = resolveTimelineScaleGeometry({
        endMs: startMs + DAY_MS,
        scale,
        startMs,
      });
      const edges = resolveTimelineWindowEdges({
        originMs: geometry.originMs,
        scale,
        windowStart: 0,
      });

      for (const [offset, edgeMs] of edges.entries()) {
        expect(edgeMs).toBe(geometry.originMs + offset * geometry.columnMs);
        expect(new Date(edgeMs).getMinutes() % SCALE_MINUTES[scale]).toBe(0);
      }
    }
  });
});

function createSourceBucket(cost: number): ActivityBucket {
  return {
    byModel: {},
    cCache: cost,
    cIn: cost,
    cOut: cost,
    key: `source-${cost}`,
    label: "",
    tl0: null,
    toolStart: 0,
    total: 0,
  };
}

function restoreTimezone(): void {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
}
