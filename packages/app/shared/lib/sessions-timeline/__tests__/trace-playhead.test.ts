import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { describe, expect, it } from "vitest";
import {
  buildTraceTimeIndex,
  nearestRowForTimestamp,
  nearestTimestampForRow,
  truncateToHourIso,
} from "../trace-playhead";

function sayItem(t: string): MergedTraceItem {
  return {
    type: "say",
    sessionId: "s1",
    t,
    tMs: 0,
    cumCostUsd: null,
    actorName: "alice",
    text: "x",
  };
}

const items: MergedTraceItem[] = [
  sayItem("2026-06-10T10:00:00.000Z"),
  sayItem("2026-06-10T10:30:00.000Z"),
  sayItem("2026-06-10T11:00:00.000Z"),
  { type: "end", sessionId: "s1", text: "done" },
];

describe("buildTraceTimeIndex", () => {
  it("indexes only items with a parseable timestamp, sorted by time", () => {
    const index = buildTraceTimeIndex(items);
    expect(index.map((entry) => entry.row)).toEqual([0, 1, 2]);
    expect(index.find((entry) => entry.row === 3)).toBeUndefined();
  });

  it("skips an unparseable timestamp and sorts out-of-order rows by time", () => {
    const index = buildTraceTimeIndex([
      sayItem("2026-06-10T12:00:00.000Z"),
      sayItem("garbage"),
      sayItem("2026-06-10T09:00:00.000Z"),
    ]);
    expect(index).toEqual([
      { row: 2, t: "2026-06-10T09:00:00.000Z", tMs: Date.UTC(2026, 5, 10, 9) },
      { row: 0, t: "2026-06-10T12:00:00.000Z", tMs: Date.UTC(2026, 5, 10, 12) },
    ]);
  });
});

describe("nearestRowForTimestamp", () => {
  const index = buildTraceTimeIndex(items);

  it("returns the row with the minimum absolute time delta", () => {
    expect(nearestRowForTimestamp(index, "2026-06-10T10:20:00.000Z")).toBe(1);
  });

  it("clamps before the first and after the last entry", () => {
    expect(nearestRowForTimestamp(index, "2026-06-10T08:00:00.000Z")).toBe(0);
    expect(nearestRowForTimestamp(index, "2026-06-10T23:00:00.000Z")).toBe(2);
  });

  it("returns the exact row when a probe lands on an interior entry", () => {
    const wide = buildTraceTimeIndex([
      sayItem("2026-06-10T10:00:00.000Z"),
      sayItem("2026-06-10T10:10:00.000Z"),
      sayItem("2026-06-10T10:20:00.000Z"),
      sayItem("2026-06-10T10:30:00.000Z"),
      sayItem("2026-06-10T10:40:00.000Z"),
    ]);
    expect(nearestRowForTimestamp(wide, "2026-06-10T10:10:00.000Z")).toBe(1);
    expect(nearestRowForTimestamp(wide, "2026-06-10T10:30:00.000Z")).toBe(3);
  });

  it("prefers the earlier row when it is closer or tied", () => {
    expect(nearestRowForTimestamp(index, "2026-06-10T10:10:00.000Z")).toBe(0);
    expect(nearestRowForTimestamp(index, "2026-06-10T10:15:00.000Z")).toBe(0);
    expect(nearestRowForTimestamp(index, "2026-06-10T10:16:00.000Z")).toBe(1);
  });

  it("returns null for an empty index or an unparseable timestamp", () => {
    expect(nearestRowForTimestamp([], "2026-06-10T10:00:00.000Z")).toBeNull();
    expect(nearestRowForTimestamp(index, "not-a-date")).toBeNull();
  });
});

describe("nearestTimestampForRow", () => {
  const index = buildTraceTimeIndex(items);

  it("returns the indexed row's timestamp, null when the row is absent", () => {
    expect(nearestTimestampForRow(index, 1)).toBe("2026-06-10T10:30:00.000Z");
    expect(nearestTimestampForRow(index, 3)).toBeNull();
  });
});

describe("truncateToHourIso", () => {
  it("truncates to the hour and passes through null/invalid", () => {
    expect(truncateToHourIso("2026-06-10T10:37:12.000Z")).toBe(
      "2026-06-10T10:00:00.000Z"
    );
    expect(truncateToHourIso(null)).toBeNull();
    expect(truncateToHourIso("nope")).toBeNull();
  });
});

describe("timeline↔trace decoupling (architecture)", () => {
  it("E1 timeline does not import the trace/playhead modules", () => {
    const timelineDir = join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../components/sessions-timeline"
    );
    const timelineModules = readdirSync(timelineDir).filter((name) =>
      TIMELINE_MODULE.test(name)
    );
    expect(timelineModules).toEqual(
      expect.arrayContaining([
        "pr-activity-timeline.tsx",
        "pr-activity-timeline-evidence.ts",
        "pr-activity-timeline-helpers.ts",
      ])
    );
    for (const name of timelineModules) {
      const source = readFileSync(join(timelineDir, name), "utf8");
      expect(source, name).not.toContain("trace-playhead");
      expect(source, name).not.toContain("session-trace");
    }
  });
});

const TIMELINE_MODULE = /^pr-activity-timeline(?:-[\w-]+)?\.tsx?$/;
