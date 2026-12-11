import {
  BranchMetricComparisonLabel,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCanonicalBranchMetricWindows } from "./branch-list-metric-projection";

const NOW = new Date("2026-08-03T00:00:00.000Z");

describe("canonical Branch metric window resolution", () => {
  it.each([
    {
      period: BranchMetricPeriod.SevenDays,
      startDate: "2026-07-27T00:00:00.000Z",
      priorStartAt: "2026-07-20T00:00:00.000Z",
      label: BranchMetricComparisonLabel.WeekOverWeek,
    },
    {
      period: BranchMetricPeriod.ThirtyDays,
      startDate: "2026-07-04T00:00:00.000Z",
      priorStartAt: "2026-06-04T00:00:00.000Z",
      label: BranchMetricComparisonLabel.MonthOverMonth,
    },
    {
      period: BranchMetricPeriod.NinetyDays,
      startDate: "2026-05-05T00:00:00.000Z",
      priorStartAt: "2026-02-04T00:00:00.000Z",
      label: BranchMetricComparisonLabel.QuarterOverQuarter,
    },
  ])(
    "resolves adjacent $period windows from an explicit range",
    ({ period, startDate, priorStartAt, label }) => {
      expect(
        resolveCanonicalBranchMetricWindows({
          startDate,
          endDate: NOW,
          now: NOW,
        })
      ).toEqual({
        period,
        label,
        current: {
          startAt: startDate,
          endAt: NOW.toISOString(),
        },
        prior: {
          startAt: priorStartAt,
          endAt: startDate,
        },
      });
    }
  );

  it("pins a start-only range to its exact canonical end", () => {
    expect(
      resolveCanonicalBranchMetricWindows({
        startDate: "2026-07-27T00:00:00.000Z",
        now: new Date("2026-08-03T00:00:01.000Z"),
      })
    ).toEqual({
      period: BranchMetricPeriod.SevenDays,
      label: BranchMetricComparisonLabel.WeekOverWeek,
      current: {
        startAt: "2026-07-27T00:00:00.000Z",
        endAt: NOW.toISOString(),
      },
      prior: {
        startAt: "2026-07-20T00:00:00.000Z",
        endAt: "2026-07-27T00:00:00.000Z",
      },
    });
  });

  it("normalizes an inclusive UTC-day end to the canonical half-open boundary", () => {
    expect(
      resolveCanonicalBranchMetricWindows({
        startDate: "2026-07-28T00:00:00.000Z",
        endDate: "2026-08-03T23:59:59.999Z",
        now: new Date("2026-08-03T12:00:00.000Z"),
      })
    ).toEqual({
      period: BranchMetricPeriod.SevenDays,
      label: BranchMetricComparisonLabel.WeekOverWeek,
      current: {
        startAt: "2026-07-28T00:00:00.000Z",
        endAt: "2026-08-04T00:00:00.000Z",
      },
      prior: {
        startAt: "2026-07-21T00:00:00.000Z",
        endAt: "2026-07-27T12:00:00.000Z",
      },
    });
  });

  it("restores the full-width prior window once the requested day has closed", () => {
    expect(
      resolveCanonicalBranchMetricWindows({
        startDate: "2026-07-28T00:00:00.000Z",
        endDate: "2026-08-03T23:59:59.999Z",
        now: new Date("2026-08-04T00:00:00.000Z"),
      }).prior
    ).toEqual({
      startAt: "2026-07-21T00:00:00.000Z",
      endAt: "2026-07-28T00:00:00.000Z",
    });
  });

  it("keeps arbitrary explicit ranges as All, and carries the requested bounds for the PR metrics (ISS-11589 D2)", () => {
    expect(
      resolveCanonicalBranchMetricWindows({
        startDate: "2026-07-01T00:00:00.000Z",
        endDate: NOW,
        now: new Date("2026-08-10T00:00:00.000Z"),
      })
    ).toEqual({
      period: BranchMetricPeriod.All,
      label: BranchMetricComparisonLabel.AllTime,
      current: { startAt: null, endAt: NOW.toISOString() },
      prior: null,
      requested: {
        startAt: "2026-07-01T00:00:00.000Z",
        endAt: NOW.toISOString(),
      },
    });
  });

  it("preserves an unbounded All range at the pinned request boundary", () => {
    expect(resolveCanonicalBranchMetricWindows({ now: NOW })).toEqual({
      period: BranchMetricPeriod.All,
      label: BranchMetricComparisonLabel.AllTime,
      current: { startAt: null, endAt: NOW.toISOString() },
      prior: null,
    });
  });

  it("classifies a Local calendar week spanning a DST transition as SevenDays", () => {
    const startDate = "2026-03-02T05:00:00.000Z";
    const endDate = "2026-03-09T03:59:59.999Z";

    const windows = resolveCanonicalBranchMetricWindows({
      startDate,
      endDate,
      now: new Date(endDate),
    });

    expect(windows.period).toBe(BranchMetricPeriod.SevenDays);
    expect(windows.label).toBe(BranchMetricComparisonLabel.WeekOverWeek);
    expect(windows.prior).not.toBeNull();
    expect(windows.current.startAt).toBe(startDate);
    expect(windows.current.endAt).toBe("2026-03-09T04:00:00.000Z");
  });

  it("still refuses a window that is merely close to seven days", () => {
    const windows = resolveCanonicalBranchMetricWindows({
      startDate: "2026-07-27T00:04:00.000Z",
      endDate: NOW,
      now: NOW,
    });

    expect(windows.period).toBe(BranchMetricPeriod.All);
    expect(windows.prior).toBeNull();
  });

  describe("window bound anchoring (ISS-9585)", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("resolves a zone-less bound to the same window on every host", () => {
      const zoneless = "2026-07-27T00:00:00";
      const unanchored: number[] = [];

      const resolved = ["UTC", "America/Chicago", "Asia/Tokyo"].map((zone) => {
        vi.stubEnv("TZ", zone);
        unanchored.push(Date.parse(zoneless));
        return resolveCanonicalBranchMetricWindows({
          startDate: zoneless,
          endDate: NOW,
          now: NOW,
        });
      });

      expect(new Set(unanchored).size).toBe(3);
      expect(resolved.map((windows) => windows.current.startAt)).toEqual([
        "2026-07-27T00:00:00.000Z",
        "2026-07-27T00:00:00.000Z",
        "2026-07-27T00:00:00.000Z",
      ]);
      expect(resolved.map((windows) => windows.period)).toEqual([
        BranchMetricPeriod.SevenDays,
        BranchMetricPeriod.SevenDays,
        BranchMetricPeriod.SevenDays,
      ]);
    });
  });
});
