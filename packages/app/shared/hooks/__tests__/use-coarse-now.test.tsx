import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCoarseNow } from "../use-coarse-now";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useCoarseNow", () => {
  it("seeds with the current instant and advances one interval at a time", () => {
    const { result } = renderHook(() => useCoarseNow(INTERVAL_MS));

    expect(result.current.getTime()).toBe(NOW.getTime());

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS);
    });
    expect(result.current.getTime()).toBe(NOW.getTime() + INTERVAL_MS);

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS);
    });
    expect(result.current.getTime()).toBe(NOW.getTime() + 2 * INTERVAL_MS);
  });

  it("holds the previous instant until the interval actually elapses", () => {
    const { result } = renderHook(() => useCoarseNow(INTERVAL_MS));
    const seeded = result.current;

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS - 1);
    });

    expect(result.current).toBe(seeded);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).not.toBe(seeded);
  });

  it("runs no timer and returns one stable instant when disabled", () => {
    const { result, rerender } = renderHook(() =>
      useCoarseNow(INTERVAL_MS, false)
    );
    const seeded = result.current;

    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS * 100);
    });

    rerender();

    expect(result.current).toBe(seeded);
    expect(result.current.getTime()).toBe(NOW.getTime());
  });

  it.each([
    ["zero", 0],
    ["negative", -1000],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("schedules nothing for a %s interval", (_label, intervalMs) => {
    const { result } = renderHook(() => useCoarseNow(intervalMs));
    const seeded = result.current;

    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS * 100);
    });
    expect(result.current).toBe(seeded);
  });

  it("clears the interval on unmount", () => {
    const { unmount } = renderHook(() => useCoarseNow(INTERVAL_MS));
    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("re-creates rather than stacks the timer when intervalMs changes", () => {
    const { result, rerender } = renderHook(
      ({ intervalMs }) => useCoarseNow(intervalMs),
      { initialProps: { intervalMs: INTERVAL_MS } }
    );

    const faster = INTERVAL_MS / 2;
    rerender({ intervalMs: faster });

    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(faster);
    });
    expect(result.current.getTime()).toBe(NOW.getTime() + faster);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("re-creates the timer when enabled flips on, and drops it when it flips off", () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useCoarseNow(INTERVAL_MS, enabled),
      { initialProps: { enabled: false } }
    );

    expect(vi.getTimerCount()).toBe(0);

    rerender({ enabled: true });
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS);
    });
    expect(result.current.getTime()).toBe(NOW.getTime() + INTERVAL_MS);

    rerender({ enabled: false });
    expect(vi.getTimerCount()).toBe(0);

    const parked = result.current;
    act(() => {
      vi.advanceTimersByTime(INTERVAL_MS * 10);
    });
    rerender({ enabled: false });
    expect(result.current).toBe(parked);
  });

  it("re-reads the clock when enabled flips on after a UTC-day rollover", () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => useCoarseNow(INTERVAL_MS, enabled),
      { initialProps: { enabled: false } }
    );

    expect(result.current.getTime()).toBe(NOW.getTime());
    expect(vi.getTimerCount()).toBe(0);

    vi.setSystemTime(AFTER_ROLLOVER);
    rerender({ enabled: true });

    expect(result.current.getTime()).toBe(AFTER_ROLLOVER.getTime());
  });

  it("does not re-render an already-enabled mount to re-read the clock", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useCoarseNow(INTERVAL_MS);
    });

    expect(renders).toBe(1);
    expect(result.current.getTime()).toBe(NOW.getTime());
  });
});

const NOW = new Date("2026-08-22T12:00:00.000Z");
const INTERVAL_MS = 30_000;

const AFTER_ROLLOVER = new Date("2026-08-25T03:00:00.000Z");
