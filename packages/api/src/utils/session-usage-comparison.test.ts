import { describe, expect, it } from "vitest";
import { resolvePriorUsageWindow } from "./session-usage-comparison.ts";

const CURRENT_START = "2026-07-08T00:00:00.000Z";
const CURRENT_END = "2026-07-14T23:59:59.999Z";

describe("resolvePriorUsageWindow (ISS-5809)", () => {
  it("returns the equal-width window immediately before the current one", () => {
    const prior = resolvePriorUsageWindow(CURRENT_START, CURRENT_END);

    expect(prior?.endDate).toBe("2026-07-07T23:59:59.999Z");
    expect(prior?.startDate).toBe("2026-07-01T00:00:00.000Z");

    const currentWidth =
      Date.parse(CURRENT_END) - Date.parse(CURRENT_START) + 1;
    const priorWidth =
      Date.parse(prior?.endDate ?? "") - Date.parse(prior?.startDate ?? "") + 1;
    expect(priorWidth).toBe(currentWidth);
  });

  it("derives an equal-span prior window from a Local-mode day window", () => {
    const localStart = "2026-08-01T10:00:00.000Z";
    const localEnd = "2026-08-08T09:59:59.999Z";

    const prior = resolvePriorUsageWindow(
      localStart,
      localEnd,
      new Date(localEnd)
    );

    const currentWidth = Date.parse(localEnd) - Date.parse(localStart) + 1;
    const priorWidth =
      Date.parse(prior?.endDate ?? "") - Date.parse(prior?.startDate ?? "") + 1;
    expect(priorWidth).toBe(currentWidth);
    expect(Date.parse(prior?.endDate ?? "")).toBeLessThan(
      Date.parse(localStart)
    );
  });

  it("keeps equal width for a window that ends mid-day, not on a UTC boundary", () => {
    const prior = resolvePriorUsageWindow(
      "2026-08-03T00:00:00.000Z",
      "2026-08-10T16:25:26.000Z",
      new Date("2026-08-11T00:00:00.000Z")
    );

    const currentWidth =
      Date.parse("2026-08-10T16:25:26.000Z") -
      Date.parse("2026-08-03T00:00:00.000Z") +
      1;
    const priorWidth =
      Date.parse(prior?.endDate ?? "") - Date.parse(prior?.startDate ?? "") + 1;
    expect(priorWidth).toBe(currentWidth);
    expect(prior?.endDate).toBe("2026-08-02T23:59:59.999Z");
  });

  it("truncates the prior window to the current window's ELAPSED span", () => {
    const prior = resolvePriorUsageWindow(
      "2026-08-04T00:00:00.000Z",
      "2026-08-10T23:59:59.999Z",
      new Date("2026-08-10T06:00:00.000Z")
    );

    expect(prior?.startDate).toBe("2026-07-28T00:00:00.000Z");
    expect(prior?.endDate).toBe("2026-08-03T06:00:00.000Z");

    const elapsedMs =
      Date.parse("2026-08-10T06:00:00.000Z") -
      Date.parse("2026-08-04T00:00:00.000Z") +
      1;
    const priorWidth =
      Date.parse(prior?.endDate ?? "") - Date.parse(prior?.startDate ?? "") + 1;
    expect(priorWidth).toBe(elapsedMs);
  });

  it("keeps the prior window at the same phase of the period, not merely the same length", () => {
    const startDate = "2026-08-04T00:00:00.000Z";
    const endDate = "2026-08-10T23:59:59.999Z";
    const now = new Date("2026-08-10T06:00:00.000Z");
    const prior = resolvePriorUsageWindow(startDate, endDate, now);

    const nominalWidthMs = Date.parse(endDate) - Date.parse(startDate) + 1;
    expect(Date.parse(prior?.startDate ?? "")).toBe(
      Date.parse(startDate) - nominalWidthMs
    );
    expect(Date.parse(prior?.endDate ?? "")).toBe(
      now.getTime() - nominalWidthMs
    );
  });

  it("leaves a fully-elapsed historical window at its full width", () => {
    const prior = resolvePriorUsageWindow(
      CURRENT_START,
      CURRENT_END,
      new Date("2026-08-10T06:00:00.000Z")
    );

    expect(prior?.endDate).toBe("2026-07-07T23:59:59.999Z");
    expect(prior?.startDate).toBe("2026-07-01T00:00:00.000Z");
  });

  it("declines a window that has not opened yet — nothing has elapsed to compare", () => {
    expect(
      resolvePriorUsageWindow(
        "2026-09-01T00:00:00.000Z",
        "2026-09-07T23:59:59.999Z",
        new Date("2026-08-10T06:00:00.000Z")
      )
    ).toBeNull();
  });

  it("declines an unbounded, malformed, or inverted range", () => {
    expect(resolvePriorUsageWindow(undefined, CURRENT_END)).toBeNull();
    expect(resolvePriorUsageWindow(CURRENT_START, undefined)).toBeNull();
    expect(resolvePriorUsageWindow(undefined, undefined)).toBeNull();
    expect(resolvePriorUsageWindow("not-a-date", CURRENT_END)).toBeNull();
    expect(resolvePriorUsageWindow(CURRENT_END, CURRENT_START)).toBeNull();
  });

  it("declines a bound whose prior window would leave the representable Date range", () => {
    const minRepresentable = "-271821-04-20T00:00:00.000Z";
    expect(Number.isFinite(Date.parse(minRepresentable))).toBe(true);
    expect(
      resolvePriorUsageWindow(
        minRepresentable,
        "2026-08-10T23:59:59.999Z",
        new Date("2026-08-10T06:00:00.000Z")
      )
    ).toBeNull();
  });
});
