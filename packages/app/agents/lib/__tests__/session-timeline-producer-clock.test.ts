import type { ActivityBucket } from "@repo/api/src/types/agent-session";
import { withProducerBinBounds } from "@repo/app/agents/components/detail/agent-session-detail-fixtures";
import { projectSessionTimeline } from "@repo/app/agents/lib/session-timeline-projection";
import {
  TIMELINE_VISIBLE_COLUMNS,
  TimelineScale,
} from "@repo/app/shared/lib/timeline-column-clock";
import { describe, expect, it } from "vitest";
import {
  costedBins,
  HOUR_MS,
  MINUTE_MS,
  SESSION_START_MS,
} from "./session-timeline-geometry-fixtures";

const BURST_START_MS = SESSION_START_MS;
const BURST_END_MS = SESSION_START_MS + 20 * MINUTE_MS;
const PAGE_WINDOW_START_MS = SESSION_START_MS - HOUR_MS;
const PAGE_WINDOW_END_MS = SESSION_START_MS + 5 * HOUR_MS;
const BURST_COLUMNS = [12, 13, 14, 15];
const BIN_COST = 2;

describe("a bin is placed by its own clock, not by dividing the page's window", () => {
  it("puts each bin's money in the columns its own bounds cover", () => {
    const projected = projectBurst();

    expect(projected.buckets[BURST_COLUMNS[0]].key).toBe(
      `${TimelineScale.FiveMinutes}-${BURST_START_MS}`
    );
    for (const index of BURST_COLUMNS) {
      expect(columnCost(projected.buckets[index])).toBeCloseTo(BIN_COST, 6);
    }
  });

  it("leaves the columns the bins never covered empty", () => {
    const projected = projectBurst();

    for (const [index, column] of projected.buckets.entries()) {
      if (BURST_COLUMNS.includes(index)) {
        continue;
      }
      expect(columnCost(column)).toBe(0);
    }
  });

  it("keeps the whole strip's money, and does not claim the bars are interpolated", () => {
    const projected = projectBurst();

    const total = projected.buckets.reduce(
      (sum, column) => sum + columnCost(column),
      0
    );
    expect(total).toBeCloseTo(BURST_COLUMNS.length * BIN_COST, 6);
    expect(projected.subColumnSource).toBe(false);
  });

  it("renders the window's full column count regardless", () => {
    expect(projectBurst().buckets).toHaveLength(TIMELINE_VISIBLE_COLUMNS);
  });
});

function projectBurst() {
  return projectSessionTimeline({
    limitDotEvents: [],
    markers: [],
    scale: TimelineScale.FiveMinutes,
    source: {
      buckets: withProducerBinBounds(costedBins(BURST_COLUMNS.length), {
        endMs: BURST_END_MS,
        startMs: BURST_START_MS,
      }),
      endMs: PAGE_WINDOW_END_MS,
      startMs: PAGE_WINDOW_START_MS,
    },
    windowStart: 0,
  });
}

function columnCost(column: ActivityBucket): number {
  return column.cIn + column.cOut + column.cCache;
}
