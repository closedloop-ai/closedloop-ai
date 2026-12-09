import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  FEATURE_FLAG_SETTLE_TIMEOUT_MS,
  useFeatureFlagSettleDeadline,
} from "../feature-flag-pending";

afterEach(cleanup);
afterEach(() => {
  vi.useRealTimers();
});

test("elapses once for a caller that mounts with its own wait", () => {
  vi.useFakeTimers();

  const { result } = renderHook(() => useFeatureFlagSettleDeadline());

  expect(result.current).toBe(false);
  act(() => {
    vi.advanceTimersByTime(FEATURE_FLAG_SETTLE_TIMEOUT_MS);
  });
  expect(result.current).toBe(true);
});

test("arms a fresh deadline for each wait a long-lived caller reports", () => {
  vi.useFakeTimers();

  const { result, rerender } = renderHook(
    ({ waiting }: { waiting: boolean }) =>
      useFeatureFlagSettleDeadline(waiting),
    { initialProps: { waiting: true } }
  );

  act(() => {
    vi.advanceTimersByTime(FEATURE_FLAG_SETTLE_TIMEOUT_MS);
  });
  expect(result.current).toBe(true);

  rerender({ waiting: false });
  expect(result.current).toBe(false);

  rerender({ waiting: true });
  expect(result.current).toBe(false);

  act(() => {
    vi.advanceTimersByTime(FEATURE_FLAG_SETTLE_TIMEOUT_MS);
  });
  expect(result.current).toBe(true);
});
