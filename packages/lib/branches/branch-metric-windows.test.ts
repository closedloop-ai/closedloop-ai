import {
  BranchMetricAvailability,
  BranchMetricComparisonLabel,
  BranchMetricDisclosure,
  BranchMetricPeriod,
} from "@repo/api/src/types/branch-metrics";
import { describe, expect, it } from "vitest";
import {
  buildAdjacentBranchMetricWindows,
  buildBranchMetricComparison,
  isTimestampInBranchMetricWindow,
} from "./branch-metric-windows";

describe("Branch metric windows", () => {
  const now = new Date("2026-08-03T21:00:00.000Z");

  it.each([
    [
      BranchMetricPeriod.SevenDays,
      "2026-07-27T21:00:00.000Z",
      "2026-07-20T21:00:00.000Z",
      "WoW",
    ],
    [
      BranchMetricPeriod.ThirtyDays,
      "2026-07-04T21:00:00.000Z",
      "2026-06-04T21:00:00.000Z",
      "MoM",
    ],
    [
      BranchMetricPeriod.SixtyDays,
      "2026-06-04T21:00:00.000Z",
      "2026-04-05T21:00:00.000Z",
      "vs prior 60d",
    ],
    [
      BranchMetricPeriod.NinetyDays,
      "2026-05-05T21:00:00.000Z",
      "2026-02-04T21:00:00.000Z",
      "QoQ",
    ],
  ])(
    "builds adjacent %s UTC windows",
    (period, startAt, priorStartAt, label) => {
      expect(buildAdjacentBranchMetricWindows(period, now)).toEqual({
        period,
        label,
        current: { startAt, endAt: now.toISOString() },
        prior: { startAt: priorStartAt, endAt: startAt },
      });
    }
  );

  it("uses half-open boundaries with no adjacent overlap", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      now
    );
    if (windows.prior === null) {
      throw new Error("expected prior window");
    }
    expect(
      isTimestampInBranchMetricWindow(windows.current.startAt, windows.current)
    ).toBe(true);
    expect(
      isTimestampInBranchMetricWindow(windows.current.startAt, windows.prior)
    ).toBe(false);
    expect(isTimestampInBranchMetricWindow(now, windows.current)).toBe(false);
  });

  it("keeps all time comparison-free", () => {
    expect(
      buildAdjacentBranchMetricWindows(BranchMetricPeriod.All, now)
    ).toEqual({
      period: BranchMetricPeriod.All,
      label: BranchMetricComparisonLabel.AllTime,
      current: { startAt: null, endAt: now.toISOString() },
      prior: null,
    });
  });

  it("truncates the prior window to the elapsed span of a still-open period", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      new Date("2026-08-04T00:00:00.000Z"),
      new Date("2026-08-03T12:00:00.000Z")
    );

    expect(windows.current).toEqual({
      startAt: "2026-07-28T00:00:00.000Z",
      endAt: "2026-08-04T00:00:00.000Z",
    });
    expect(windows.prior).toEqual({
      startAt: "2026-07-21T00:00:00.000Z",
      endAt: "2026-07-27T12:00:00.000Z",
    });
  });

  it("leaves the prior window at full width once the period has fully elapsed", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      now,
      new Date("2026-08-04T00:00:00.000Z")
    );

    expect(windows.prior).toEqual({
      startAt: "2026-07-20T21:00:00.000Z",
      endAt: "2026-07-27T21:00:00.000Z",
    });
  });

  it("drops the comparison for a period that has not opened yet", () => {
    const windows = buildAdjacentBranchMetricWindows(
      BranchMetricPeriod.SevenDays,
      new Date("2026-09-07T00:00:00.000Z"),
      new Date("2026-08-03T12:00:00.000Z")
    );

    expect(windows.prior).toBeNull();
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        { startAt: null, endAt: windows.current.endAt },
        { state: BranchMetricAvailability.Complete, value: 10 },
        { state: BranchMetricAvailability.Unavailable, value: null }
      ).deltaPct.state
    ).toBe(BranchMetricAvailability.Unavailable);
  });

  it("computes the exact percentage only from complete nonzero values", () => {
    const result = buildBranchMetricComparison(
      BranchMetricComparisonLabel.WeekOverWeek,
      {
        startAt: "2026-07-20T21:00:00.000Z",
        endAt: "2026-07-27T21:00:00.000Z",
      },
      { state: BranchMetricAvailability.Complete, value: 15 },
      { state: BranchMetricAvailability.Complete, value: 10 }
    );
    expect(result.deltaPct).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 50,
    });
  });

  it("returns N/A for a zero prior", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 1 },
        { state: BranchMetricAvailability.Complete, value: 0 }
      ).deltaPct.state
    ).toBe(BranchMetricAvailability.NotApplicable);
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 1 },
        { state: BranchMetricAvailability.Complete, value: 0.5 }
      ).deltaPct.state
    ).toBe(BranchMetricAvailability.NotApplicable);
  });

  it("publishes a partial percentage rather than refusing one", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 15 },
        {
          state: BranchMetricAvailability.Partial,
          value: 10,
          coverage: { included: 1, total: 2 },
          disclosure: BranchMetricDisclosure.PrIncomplete,
        }
      ).deltaPct
    ).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 50,
      disclosure: BranchMetricDisclosure.PrIncomplete,
    });
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        {
          state: BranchMetricAvailability.Partial,
          value: 5,
          disclosure: BranchMetricDisclosure.CostIncomplete,
        },
        { state: BranchMetricAvailability.Complete, value: 10 }
      ).deltaPct
    ).toEqual({
      state: BranchMetricAvailability.Partial,
      value: -50,
      disclosure: BranchMetricDisclosure.CostIncomplete,
    });
  });

  it("falls back to the cause-free sentence when the two windows disagree", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        {
          state: BranchMetricAvailability.Partial,
          value: 15,
          disclosure: BranchMetricDisclosure.CostIncomplete,
        },
        {
          state: BranchMetricAvailability.Partial,
          value: 10,
          disclosure: BranchMetricDisclosure.PrIncomplete,
        }
      ).deltaPct
    ).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 50,
      disclosure: BranchMetricDisclosure.DefaultIncomplete,
    });
  });

  it("still declines when a side produced no number, naming the absent side", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 1 },
        { state: BranchMetricAvailability.Unavailable, value: null }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.Unavailable, value: null });
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Unavailable, value: null },
        { state: BranchMetricAvailability.Complete, value: 1 }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.Unavailable, value: null });
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        {
          state: BranchMetricAvailability.Partial,
          value: 1,
          disclosure: BranchMetricDisclosure.DefaultIncomplete,
        },
        { state: BranchMetricAvailability.NoData, value: null }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.NotApplicable, value: null });
  });

  it("rounds the percentage to a whole percent", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 13 },
        { state: BranchMetricAvailability.Complete, value: 9 }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.Complete, value: 44 });
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        {
          state: BranchMetricAvailability.Partial,
          value: 13,
          disclosure: BranchMetricDisclosure.PrIncomplete,
        },
        { state: BranchMetricAvailability.Complete, value: 9 }
      ).deltaPct
    ).toEqual({
      state: BranchMetricAvailability.Partial,
      value: 44,
      disclosure: BranchMetricDisclosure.PrIncomplete,
    });
  });

  it("declines at the display ceiling rather than minting a clamp-shaped figure", () => {
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 1099 },
        { state: BranchMetricAvailability.Complete, value: 100 }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.NotApplicable, value: null });
    expect(
      buildBranchMetricComparison(
        BranchMetricComparisonLabel.WeekOverWeek,
        PRIOR_WINDOW,
        { state: BranchMetricAvailability.Complete, value: 1098 },
        { state: BranchMetricAvailability.Complete, value: 100 }
      ).deltaPct
    ).toEqual({ state: BranchMetricAvailability.Complete, value: 998 });
  });
});

const PRIOR_WINDOW = {
  startAt: "2026-07-20T21:00:00.000Z",
  endAt: "2026-07-27T21:00:00.000Z",
};
