import { withProducerBinBounds } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { projectSessionTimeline } from "@repo/app/agents/lib/session-timeline-projection";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import {
  resolveTimelineScaleGeometry,
  TIMELINE_SCALE_OPTIONS,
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

function projectAcross({
  binCount,
  scale,
  spanMs,
  windowStart = 0,
}: {
  binCount: number;
  scale: TimelineScale;
  spanMs: number;
  windowStart?: number;
}) {
  const window = {
    endMs: SESSION_START_MS + spanMs,
    startMs: SESSION_START_MS,
  };
  return projectSessionTimeline({
    limitDotEvents: [],
    markers: [],
    scale,
    source: {
      buckets: withProducerBinBounds(costedBins(binCount), window),
      endMs: window.endMs,
      startMs: window.startMs,
    },
    windowStart,
  });
}

describe("every scale the toggle offers renders exactly 24 buckets", () => {
  for (const scale of TIMELINE_SCALE_OPTIONS) {
    it(`renders 24 buckets at ${scale}`, () => {
      const projected = projectAcross({
        binCount: 40,
        scale,
        spanMs: 40 * 24 * HOUR_MS,
      });

      expect(projected.buckets).toHaveLength(24);
      expect(projected.totalColumns).toBeGreaterThan(24);
    });
  }

  it("still renders 24 for a session far SHORTER than one window", () => {
    const projected = projectAcross({
      binCount: 8,
      scale: TimelineScale.TwelveHours,
      spanMs: 3 * MINUTE_MS,
    });

    expect(projected.buckets).toHaveLength(24);
    expect(projected.maxWindowStart).toBe(0);
  });

  it("still renders 24 for an awkward span that ends mid-column", () => {
    const projected = projectAcross({
      binCount: 40,
      scale: TimelineScale.FifteenMinutes,
      spanMs: 6 * HOUR_MS + 7 * MINUTE_MS + 30_000,
    });

    expect(projected.buckets).toHaveLength(24);
  });

  it("starts every 1h column on the local hour in a half-hour-offset zone", () => {
    const projected = projectAcross({
      binCount: 12,
      scale: TimelineScale.OneHour,
      spanMs: 5 * HOUR_MS,
    });

    expect(new Date(projected.originMs).getMinutes()).toBe(0);
    expect(new Date(projected.windowStartMs).getMinutes()).toBe(0);
  });
});

function costOf(bucket: { cCache: number; cIn: number; cOut: number }): number {
  return bucket.cCache + bucket.cIn + bucket.cOut;
}

function pageAcrossWholeSpan({
  binCount,
  scale,
  spanMs,
}: {
  binCount: number;
  scale: TimelineScale;
  spanMs: number;
}): Map<string, number> {
  const geometry = resolveTimelineScaleGeometry({
    endMs: SESSION_START_MS + spanMs,
    scale,
    startMs: SESSION_START_MS,
  });
  const reached = new Map<string, number>();
  for (let start = 0; start <= geometry.maxWindowStart; start += 1) {
    for (const [index, bucket] of projectAcross({
      binCount,
      scale,
      spanMs,
      windowStart: start,
    }).buckets.entries()) {
      reached.set(String(start + index), costOf(bucket));
    }
  }
  return reached;
}

describe("the projection never truncates the source population", () => {
  it("keeps every source dollar reachable by scrubbing the whole span", () => {
    const binCount = 40;
    const spanMs = 40 * HOUR_MS;
    const reached = pageAcrossWholeSpan({
      binCount,
      scale: TimelineScale.OneHour,
      spanMs,
    });

    expect(reached.size).toBe(
      resolveTimelineScaleGeometry({
        endMs: SESSION_START_MS + spanMs,
        scale: TimelineScale.OneHour,
        startMs: SESSION_START_MS,
      }).totalColumns
    );
    expect(
      [...reached.values()].reduce((sum, cost) => sum + cost, 0)
    ).toBeCloseTo(binCount * 2, 6);
  });

  it("keeps every source dollar reachable at a scale FINER than the bins", () => {
    const binCount = 40;
    const reached = pageAcrossWholeSpan({
      binCount,
      scale: TimelineScale.FiveMinutes,
      spanMs: 6 * HOUR_MS,
    });

    expect(
      [...reached.values()].reduce((sum, cost) => sum + cost, 0)
    ).toBeCloseTo(binCount * 2, 6);
  });

  it("keeps the whole EVENT population when one window covers the span", () => {
    const binCount = 12;
    const projected = projectAcross({
      binCount,
      scale: TimelineScale.OneHour,
      spanMs: 6 * HOUR_MS,
    });

    expect(
      projected.buckets.reduce((sum, bucket) => sum + bucket.total, 0)
    ).toBe(binCount * 2);
    expect(
      projected.buckets.reduce((sum, bucket) => sum + bucket.toolStart, 0)
    ).toBe(binCount);
  });
});
