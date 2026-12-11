import { stableUtcPriorWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import { resolvePriorUsageWindow } from "@repo/api/src/utils/session-usage-comparison";
import { describe, expect, it } from "vitest";

const CASES: { name: string; start: string; end: string; now: string }[] = [
  {
    name: "7 UTC days, midday",
    start: "2026-09-11T00:00:00.000Z",
    end: "2026-09-17T23:59:59.999Z",
    now: "2026-09-17T12:00:00.000Z",
  },
  {
    name: "7 UTC days, just after UTC midnight",
    start: "2026-09-11T00:00:00.000Z",
    end: "2026-09-17T23:59:59.999Z",
    now: "2026-09-17T00:00:00.001Z",
  },
  {
    name: "30 UTC days across a month boundary",
    start: "2026-08-19T00:00:00.000Z",
    end: "2026-09-17T23:59:59.999Z",
    now: "2026-09-17T18:30:00.000Z",
  },
  {
    name: "90 UTC days across a year boundary",
    start: "2025-12-02T00:00:00.000Z",
    end: "2026-03-01T23:59:59.999Z",
    now: "2026-03-01T06:00:00.000Z",
  },
  {
    name: "a window already fully in the past",
    start: "2026-09-11T00:00:00.000Z",
    end: "2026-09-17T23:59:59.999Z",
    now: "2026-10-01T00:00:00.000Z",
  },
];

describe("the insights and Sessions prior windows are one rule (ISS-10583)", () => {
  it.each(CASES)("$name", ({ start, end, now }) => {
    const sessions = resolvePriorUsageWindow(start, end, new Date(now));
    const insights = stableUtcPriorWindow(
      new Date(start),
      new Date(end),
      new Date(Math.min(Date.parse(now), Date.parse(end)))
    );
    expect({
      startDate: insights?.start.toISOString(),
      endDate: insights?.end.toISOString(),
    }).toEqual({
      startDate: sessions?.startDate,
      endDate: sessions?.endDate,
    });
    expect(sessions).not.toBeNull();
  });
});
