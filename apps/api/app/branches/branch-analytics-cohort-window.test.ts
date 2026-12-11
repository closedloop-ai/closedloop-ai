import { describe, expect, it } from "vitest";
import {
  branchAnalyticsCohortSpan,
  branchAnalyticsCohortWindow,
  isInBranchAnalyticsCohortWindow,
} from "./branch-analytics-cohort-window";

const NOW = new Date("2026-08-20T12:00:00.000Z");
const STABLE_SEVEN_DAYS = {
  startDate: new Date("2026-08-14T00:00:00.000Z"),
  endDate: new Date("2026-08-20T23:59:59.999Z"),
};

describe("branchAnalyticsCohortWindow (ISS-13945 windowed cohort)", () => {
  it("returns no window for an unbounded request, so reads keep the full corpus", () => {
    expect(branchAnalyticsCohortWindow({}, NOW)).toBeNull();
  });

  it("adds the elapsed-matched prior window to a 7-day request", () => {
    const window = branchAnalyticsCohortWindow(STABLE_SEVEN_DAYS, NOW);

    expect(window).toEqual({
      ...STABLE_SEVEN_DAYS,
      prior: {
        startAt: new Date("2026-08-07T00:00:00.000Z"),
        endAt: new Date("2026-08-13T12:00:00.000Z"),
      },
    });
    expect(window && branchAnalyticsCohortSpan(window)).toEqual({
      startDate: new Date("2026-08-07T00:00:00.000Z"),
      endDate: STABLE_SEVEN_DAYS.endDate,
    });
  });

  it.each([
    ["requested window", "2026-08-15T00:00:00.000Z", true],
    ["requested start", "2026-08-14T00:00:00.000Z", true],
    ["prior window", "2026-08-13T06:00:00.000Z", true],
    ["prior start", "2026-08-07T00:00:00.000Z", true],
    [
      "gap between prior end and requested start",
      "2026-08-13T18:00:00.000Z",
      false,
    ],
    ["prior end, exclusive", "2026-08-13T12:00:00.000Z", false],
    ["before the prior window", "2026-08-06T23:59:59.999Z", false],
    ["after now, retained", "2026-08-20T23:00:00.000Z", true],
  ])("7-day cohort: %s (%s) counts: %s", (_name, at, expected) => {
    const window = branchAnalyticsCohortWindow(STABLE_SEVEN_DAYS, NOW);
    if (!window) {
      throw new Error("expected a bounded window");
    }

    expect(isInBranchAnalyticsCohortWindow(new Date(at), window, NOW)).toBe(
      expected
    );
  });

  it("retains a branch with no activity instant", () => {
    const window = branchAnalyticsCohortWindow(STABLE_SEVEN_DAYS, NOW);
    if (!window) {
      throw new Error("expected a bounded window");
    }

    expect(isInBranchAnalyticsCohortWindow(null, window, NOW)).toBe(true);
  });

  it("reads a custom range as the requested window alone", () => {
    const custom = {
      startDate: new Date("2026-08-01T00:00:00.000Z"),
      endDate: new Date("2026-08-10T00:00:00.000Z"),
    };
    const window = branchAnalyticsCohortWindow(custom, NOW);
    if (!window) {
      throw new Error("expected a bounded window");
    }

    expect(window.prior).toBeNull();
    expect(branchAnalyticsCohortSpan(window)).toEqual(custom);
    expect(
      isInBranchAnalyticsCohortWindow(
        new Date("2026-07-31T23:59:59.999Z"),
        window,
        NOW
      )
    ).toBe(false);
    expect(
      isInBranchAnalyticsCohortWindow(
        new Date("2026-08-10T00:00:00.000Z"),
        window,
        NOW
      )
    ).toBe(true);
    expect(
      isInBranchAnalyticsCohortWindow(
        new Date("2026-08-10T00:00:00.001Z"),
        window,
        NOW
      )
    ).toBe(false);
  });
});
