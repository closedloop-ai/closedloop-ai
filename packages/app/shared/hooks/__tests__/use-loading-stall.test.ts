import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLoadingStall } from "../use-loading-stall";

const THRESHOLDS = { softMs: 10_000, hardMs: 30_000 };

describe("useLoadingStall", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("escalates none → soft → hard as the thresholds elapse", () => {
    const { result } = renderHook(() => useLoadingStall(true, THRESHOLDS));

    expect(result.current).toBe("none");

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.softMs);
    });
    expect(result.current).toBe("soft");

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.hardMs - THRESHOLDS.softMs);
    });
    expect(result.current).toBe("hard");
  });

  it("resets to none when the load resolves (active → false)", () => {
    const { result, rerender } = renderHook(
      ({ active }: { active: boolean }) => useLoadingStall(active, THRESHOLDS),
      { initialProps: { active: true } }
    );

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.hardMs);
    });
    expect(result.current).toBe("hard");

    rerender({ active: false });
    expect(result.current).toBe("none");
  });

  it("restarts the budget when the reset token changes (Retry mid-stall)", () => {
    const { result, rerender } = renderHook(
      ({ token }: { token: number }) =>
        useLoadingStall(true, THRESHOLDS, token),
      { initialProps: { token: 0 } }
    );

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.hardMs);
    });
    expect(result.current).toBe("hard");

    rerender({ token: 1 });
    expect(result.current).toBe("none");

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.softMs);
    });
    expect(result.current).toBe("soft");
  });

  it("stops escalating after unmount — the pending hard timer is cleared", () => {
    const { result, unmount } = renderHook(() =>
      useLoadingStall(true, THRESHOLDS)
    );

    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.softMs);
    });
    expect(result.current).toBe("soft");

    unmount();
    act(() => {
      vi.advanceTimersByTime(THRESHOLDS.hardMs);
    });
    expect(result.current).toBe("soft");
  });
});
