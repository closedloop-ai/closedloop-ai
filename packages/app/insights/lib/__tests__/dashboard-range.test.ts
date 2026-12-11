import { insightsPeriodDays } from "@closedloop-ai/loops-api/insights";
import { stableUtcListWindow } from "@closedloop-ai/loops-api/stable-utc-window";
import {
  DATE_RANGES,
  getStableUtcDateWindowForRange,
} from "@repo/app/shared/lib/format-utils";
import { describe, expect, it } from "vitest";
import {
  DASHBOARD_DATE_RANGES,
  type DashboardDateRange,
  dashboardPeriodLabel,
  GROWTH_LABEL,
  RANGE_TO_PERIOD,
  RUM_VIEW_RANGE_UNTAGGED,
  rumPeriodForRange,
} from "../dashboard-range";

const cases: Array<{
  range: DashboardDateRange;
  period: string;
  deltaLabel: string;
  periodLabel: string;
}> = [
  { range: "7d", period: "7", deltaLabel: "WoW", periodLabel: "Last 7 days" },
  {
    range: "30d",
    period: "30",
    deltaLabel: "MoM",
    periodLabel: "Last 30 days",
  },
  {
    range: "90d",
    period: "90",
    deltaLabel: "QoQ",
    periodLabel: "Last 90 days",
  },
  {
    range: "all",
    period: "all",
    deltaLabel: "all time",
    periodLabel: "Last 90 days (max)",
  },
];

describe("dashboard-range maps", () => {
  it.each(cases)(
    "$range -> period $period, delta $deltaLabel, label $periodLabel",
    ({ range, period, deltaLabel, periodLabel }) => {
      expect(RANGE_TO_PERIOD[range]).toBe(period);
      expect(GROWTH_LABEL[range]).toBe(deltaLabel);
      expect(dashboardPeriodLabel(range)).toBe(periodLabel);
    }
  );
});

describe("60d range", () => {
  it("is offered to the lists but not the dashboard", () => {
    expect(DATE_RANGES).toContain("60d");
    expect(DASHBOARD_DATE_RANGES).not.toContain("60d");
  });

  it("names its comparison caption", () => {
    expect(GROWTH_LABEL["60d"]).toBe("vs prior 60d");
    expect(dashboardPeriodLabel("60d")).toBe("Last 60 days");
  });

  it("marks the RUM range untagged, distinctly from not-yet-known", () => {
    expect(rumPeriodForRange("60d")).toBe(RUM_VIEW_RANGE_UNTAGGED);
    expect(rumPeriodForRange("60d")).not.toBeNull();
    expect(rumPeriodForRange("30d")).toBe("30");
  });

  it("resolves to a window 30 days wider than 30d and 30 narrower than 90d", () => {
    const now = new Date("2026-10-08T13:45:12.345Z");
    const width = (range: "30d" | "60d" | "90d") => {
      const { startDate, endDate } = getStableUtcDateWindowForRange(range, now);
      return Date.parse(endDate ?? "") - Date.parse(startDate ?? "");
    };
    const day = 24 * 60 * 60 * 1000;
    expect(width("60d") - width("30d")).toBe(30 * day);
    expect(width("90d") - width("60d")).toBe(30 * day);
  });
});

describe("Dashboard and Branches list window bounds", () => {
  const RANGES = DASHBOARD_DATE_RANGES;
  const CLOCKS = [
    new Date("2026-10-08T00:00:00.000Z"),
    new Date("2026-10-08T13:45:12.345Z"),
    new Date("2026-10-08T23:59:59.999Z"),
  ];

  for (const range of RANGES) {
    it(`resolves the ${range} range to the Branches list window`, () => {
      for (const now of CLOCKS) {
        expect(
          stableUtcListWindow(insightsPeriodDays(RANGE_TO_PERIOD[range]), now)
        ).toEqual(getStableUtcDateWindowForRange(range, now));
      }
    });
  }
});
