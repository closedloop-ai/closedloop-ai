import {
  makeBranchDetail,
  makeBranchSession,
} from "@repo/app/branches/__tests__/branch-fixtures";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { TIMELINE_SCALE_OPTIONS } from "@repo/app/shared/lib/timeline-scale";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildActorColorDomain } from "../timeline-actor-domain";
import { buildSessionTimeline } from "../timeline-buckets";
import { MAX_TIMELINE_DAYS, TimelineGrouping } from "../timeline-model";

const EASTERN = "America/New_York";
const KOLKATA = "Asia/Kolkata";
const HOUR_MS = 3_600_000;
const originalTimezone = process.env.TZ;

function timelineOf(
  detail: ReturnType<typeof makeBranchDetail>,
  options: { scale?: TimelineScale; windowStart?: number } = {}
) {
  return buildSessionTimeline(
    detail,
    buildActorColorDomain(
      detail.sessions.map((session) => session.ownerUserId ?? null)
    ),
    TimelineGrouping.SessionOwner,
    { windowStart: 0, ...options }
  );
}

function longRunningBranch(over: { startedAt: string; endedAt: string }) {
  return makeBranchDetail({
    estimatedCostUsd: 120,
    sessions: [
      makeBranchSession({
        sessionId: "long",
        estimatedCostUsd: 120,
        ownerUserId: "u1",
        ownerUserName: "Cosimo",
        ...over,
      }),
    ],
  });
}

afterAll(() => {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
});

describe("every supported scale renders exactly 24 visible buckets", () => {
  const detail = longRunningBranch({
    endedAt: "2026-07-01T00:00:00.000Z",
    startedAt: "2026-06-01T00:00:00.000Z",
  });

  for (const scale of TIMELINE_SCALE_OPTIONS) {
    it(`renders 24 columns at ${scale}`, () => {
      const timeline = timelineOf(detail, { scale });

      expect(timeline.columns).toHaveLength(24);
      expect(timeline.totalColumns).toBeGreaterThan(24);
      expect(timeline.maxWindowStart).toBe(timeline.totalColumns - 24);
    });
  }

  it("still renders 24 after the scrubber pans to the far end", () => {
    const timeline = timelineOf(detail, {
      scale: TimelineScale.FifteenMinutes,
      windowStart: Number.MAX_SAFE_INTEGER,
    });

    expect(timeline.columns).toHaveLength(24);
    expect(timeline.windowStart).toBe(timeline.maxWindowStart);
  });
});

describe("awkward spans keep the window contract", () => {
  it("keeps 24 columns for a span that ends mid-column", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "2026-06-02T02:07:00.000Z",
        startedAt: "2026-06-01T01:00:00.000Z",
      }),
      { scale: TimelineScale.OneHour }
    );

    expect(timeline.columns).toHaveLength(24);
    expect(timeline.totalColumns).toBe(26);
  });

  it("draws one column for a span shorter than a single column", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "2026-06-01T10:00:30.000Z",
        startedAt: "2026-06-01T10:00:00.000Z",
      }),
      { scale: TimelineScale.OneHour }
    );

    expect(timeline.columns).toHaveLength(1);
    expect(timeline.totalColumns).toBe(1);
    expect(timeline.maxWindowStart).toBe(0);
  });
});

describe("columns land on the VIEWER's clock, not the epoch's", () => {
  beforeAll(() => {
    process.env.TZ = KOLKATA;
  });

  it("starts a 1h column on the local hour in a half-hour-offset zone", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "2026-06-01T14:00:00.000Z",
        startedAt: "2026-06-01T10:20:00.000Z",
      }),
      { scale: TimelineScale.OneHour }
    );
    const firstColumn = new Date(timeline.columns[0]?.hourStart ?? "");

    expect(firstColumn.getMinutes()).toBe(0);
    expect(firstColumn.getSeconds()).toBe(0);
    for (const column of timeline.columns) {
      expect(new Date(column.hourStart).getMinutes()).toBe(0);
    }
  });

  it("starts a 12h column on local midnight or noon", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "2026-06-05T00:00:00.000Z",
        startedAt: "2026-06-01T10:20:00.000Z",
      }),
      { scale: TimelineScale.TwelveHours }
    );

    for (const column of timeline.columns) {
      const local = new Date(column.hourStart);
      expect([0, 12]).toContain(local.getHours());
      expect(local.getMinutes()).toBe(0);
    }
  });
});

describe("a 12h column that swallows a DST transition is not 12 real hours", () => {
  beforeAll(() => {
    process.env.TZ = EASTERN;
  });

  it("keeps the boundary after spring-forward on local noon", () => {
    const startMs = new Date(2026, 2, 8, 0, 30).getTime();
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: new Date(startMs + 4 * 24 * HOUR_MS).toISOString(),
        startedAt: new Date(startMs).toISOString(),
      }),
      { scale: TimelineScale.TwelveHours }
    );
    const first = Date.parse(timeline.columns[0]?.hourStart ?? "");
    const second = Date.parse(timeline.columns[1]?.hourStart ?? "");

    expect(new Date(first).getHours()).toBe(0);
    expect(new Date(second).getHours()).toBe(12);
    expect(second - first).toBe(11 * HOUR_MS);
  });
});

describe("the 90-day span cap bounds the SPAN, not the window", () => {
  it("caps an outlier far-future end instead of allocating unbounded columns", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "9999-01-01T00:00:00.000Z",
        startedAt: "2026-06-10T10:00:00.000Z",
      }),
      { scale: TimelineScale.OneHour }
    );
    const maxHours = 24 * 90;

    expect(timeline.totalColumns).toBe(maxHours);
    expect(timeline.columns).toHaveLength(24);
    expect(timeline.fullStartMs).toBe(Date.parse("2026-06-10T10:00:00.000Z"));
    expect(timeline.fullEndMs).toBe(
      (timeline.fullStartMs ?? 0) + maxHours * HOUR_MS
    );
  });

  it("keeps the clamped Session's whole spend reachable and marks it truncated", () => {
    const detail = longRunningBranch({
      endedAt: "2026-04-11T10:00:00.000Z",
      startedAt: "2026-01-01T10:00:00.000Z",
    });
    const timeline = timelineOf(detail, { scale: TimelineScale.OneHour });
    const reached = new Map<string, number>();
    for (let start = 0; start <= timeline.maxWindowStart; start += 24) {
      for (const column of timelineOf(detail, {
        scale: TimelineScale.OneHour,
        windowStart: start,
      }).columns) {
        reached.set(column.hourStart, column.total);
      }
    }

    expect(timeline.totalColumns).toBe(24 * 90);
    expect(timeline.columns).toHaveLength(24);
    expect(timeline.chartableCostUsd).toBeCloseTo(120 * (90 / 100));
    expect(
      [...reached.values()].reduce((sum, total) => sum + total, 0)
    ).toBeCloseTo(timeline.chartableCostUsd ?? 0);
    expect(
      timeline.truncatedSessions.map((session) => session.sessionId)
    ).toEqual(["long"]);
  });
});

describe("the span cap counts CANONICAL columns, not nominal ones", () => {
  beforeAll(() => {
    process.env.TZ = EASTERN;
  });

  it("keeps the final 12h column of a run exactly as long as the cap allows", () => {
    const startMs = new Date(2026, 1, 1, 0, 0, 0, 0).getTime();
    const endMs = startMs + MAX_TIMELINE_DAYS * 24 * HOUR_MS;
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: new Date(endMs).toISOString(),
        startedAt: new Date(startMs).toISOString(),
      }),
      { scale: TimelineScale.TwelveHours }
    );

    expect(timeline.totalColumns).toBe(181);
    expect(timeline.fullEndMs ?? 0).toBeGreaterThanOrEqual(endMs);
  });

  it("does not report a run truncated at exactly the span the cap allows", () => {
    const startMs = new Date(2026, 1, 1, 0, 0, 0, 0).getTime();
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: new Date(
          startMs + MAX_TIMELINE_DAYS * 24 * HOUR_MS
        ).toISOString(),
        startedAt: new Date(startMs).toISOString(),
      }),
      { scale: TimelineScale.TwelveHours }
    );

    expect(timeline.truncatedSessions).toEqual([]);
  });

  it("still refuses more than the capped span for a far-future outlier", () => {
    const timeline = timelineOf(
      longRunningBranch({
        endedAt: "9999-01-01T00:00:00.000Z",
        startedAt: "2026-02-01T00:00:00.000Z",
      }),
      { scale: TimelineScale.TwelveHours }
    );

    expect(timeline.totalColumns).toBeLessThanOrEqual(
      2 * MAX_TIMELINE_DAYS + 1
    );
    expect(timeline.columns).toHaveLength(24);
  });
});

describe("the projection never truncates the event population", () => {
  it("reaches every costed column by scrubbing, and the total reconciles", () => {
    const detail = longRunningBranch({
      endedAt: "2026-06-04T00:00:00.000Z",
      startedAt: "2026-06-01T00:00:00.000Z",
    });
    const reached = new Map<string, number>();
    const probe = timelineOf(detail, { scale: TimelineScale.OneHour });
    for (let start = 0; start <= probe.maxWindowStart; start += 1) {
      for (const column of timelineOf(detail, {
        scale: TimelineScale.OneHour,
        windowStart: start,
      }).columns) {
        reached.set(column.hourStart, column.total);
      }
    }

    expect(reached.size).toBe(probe.totalColumns);
    expect(
      [...reached.values()].reduce((sum, total) => sum + total, 0)
    ).toBeCloseTo(probe.chartableCostUsd ?? 0);
    expect(probe.chartableCostUsd).toBeCloseTo(120);
  });
});
