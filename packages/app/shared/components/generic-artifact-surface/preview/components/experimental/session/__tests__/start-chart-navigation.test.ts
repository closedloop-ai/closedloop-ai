import { describe, expect, it, vi } from "vitest";
import {
  type ChartNavigationState,
  startChartNavigation,
} from "../timeline-model";

const PLOT = { left: 100, width: 200 };

function start(overrides: Partial<Parameters<typeof startChartNavigation>[1]>) {
  const apply = vi.fn<(next: ChartNavigationState) => void>();
  const target = startChartNavigation(apply, {
    atMinutes: 30,
    durationMinutes: 90,
    windowStart: 4,
    ...overrides,
  });
  return {
    applied: apply.mock.calls[0]?.[0],
    calls: apply.mock.calls.length,
    target,
  };
}

describe("startChartNavigation", () => {
  it("pins the window and places the cursor where the pointer is over the plot", () => {
    const { applied, calls, target } = start({
      clientX: 150,
      plotBounds: PLOT,
    });
    expect(calls).toBe(1);
    expect(target).toBe(30);
    expect(applied).toEqual({
      cursorPercent: 25,
      settled: false,
      targetMinutes: 30,
      windowStart: 4,
    });
  });

  it("clamps the target into the session", () => {
    expect(start({ atMinutes: -10 }).target).toBe(0);
    const { applied, target } = start({ atMinutes: 500 });
    expect(target).toBe(90);
    expect(applied?.targetMinutes).toBe(90);
  });

  it("clamps the cursor to the plot's edges", () => {
    expect(start({ clientX: 0, plotBounds: PLOT }).applied?.cursorPercent).toBe(
      0
    );
    expect(
      start({ clientX: 900, plotBounds: PLOT }).applied?.cursorPercent
    ).toBe(100);
  });

  it("leaves the cursor unplaced without a pointer or a measured plot", () => {
    expect(start({ plotBounds: PLOT }).applied?.cursorPercent).toBeNull();
    expect(start({ clientX: 150 }).applied?.cursorPercent).toBeNull();
    expect(
      start({ clientX: 150, plotBounds: { left: 100, width: 0 } }).applied
        ?.cursorPercent
    ).toBeNull();
  });
});
