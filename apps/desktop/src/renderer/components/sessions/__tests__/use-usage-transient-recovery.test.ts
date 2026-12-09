import {
  MAX_TRANSIENT_QUERY_RETRIES,
  queryRetryDelay,
} from "@repo/app/shared/query/query-client";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUsageTransientRecovery } from "../sessions-transient-read-state";

type Deferred = { promise: Promise<unknown>; settle: () => void };

function createDeferred(): Deferred {
  let settle: () => void = () => undefined;
  const promise = new Promise<unknown>((resolve) => {
    settle = () => resolve(undefined);
  });
  return { promise, settle };
}

describe("useUsageTransientRecovery (ISS-4561)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-10T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds the recovering state until the final refetch settles still-failing", async () => {
    const pending: Deferred[] = [];
    const refetch = vi.fn(() => {
      const deferred = createDeferred();
      pending.push(deferred);
      return deferred.promise;
    });

    const { result } = renderHook(() =>
      useUsageTransientRecovery({
        readGateOpen: true,
        usageError: true,
        usageErrorTransient: true,
        refetch,
      })
    );

    expect(result.current.usageRecoveryExhausted).toBe(false);

    for (let attempt = 0; attempt < MAX_TRANSIENT_QUERY_RETRIES; attempt++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(queryRetryDelay(attempt));
      });
      expect(refetch).toHaveBeenCalledTimes(attempt + 1);
      expect(result.current.usageRecoveryExhausted).toBe(false);

      await act(async () => {
        pending[attempt].settle();
        await pending[attempt].promise;
      });
    }

    expect(result.current.usageRecoveryExhausted).toBe(true);
    expect(refetch).toHaveBeenCalledTimes(MAX_TRANSIENT_QUERY_RETRIES);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        queryRetryDelay(MAX_TRANSIENT_QUERY_RETRIES)
      );
    });
    expect(refetch).toHaveBeenCalledTimes(MAX_TRANSIENT_QUERY_RETRIES);
  });

  it("resets and stops refetching when the usage half recovers mid-window", async () => {
    const refetch = vi.fn(() => Promise.resolve(undefined));
    const { result, rerender } = renderHook(
      ({ candidate }: { candidate: boolean }) =>
        useUsageTransientRecovery({
          readGateOpen: true,
          usageError: candidate,
          usageErrorTransient: candidate,
          refetch,
        }),
      { initialProps: { candidate: true } }
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(queryRetryDelay(0));
    });
    expect(refetch).toHaveBeenCalledTimes(1);

    rerender({ candidate: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        queryRetryDelay(0) + queryRetryDelay(1) + queryRetryDelay(2)
      );
    });

    expect(result.current.usageRecoveryExhausted).toBe(false);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("cancels the pending attempt's bookkeeping on unmount", async () => {
    const deferred = createDeferred();
    const refetch = vi.fn(() => deferred.promise);
    const { unmount } = renderHook(() =>
      useUsageTransientRecovery({
        readGateOpen: true,
        usageError: true,
        usageErrorTransient: true,
        refetch,
      })
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(queryRetryDelay(0));
    });
    expect(refetch).toHaveBeenCalledTimes(1);

    unmount();
    await act(async () => {
      deferred.settle();
      await deferred.promise;
      await vi.advanceTimersByTimeAsync(queryRetryDelay(1));
    });

    expect(refetch).toHaveBeenCalledTimes(1);
  });
});

describe("useUsageTransientRecovery read gate (ISS-6382)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-10T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("dispatches nothing while the read gate is closed, then recovers once it opens", async () => {
    const refetch = vi.fn(() => Promise.resolve(undefined));
    const { result, rerender } = renderHook(
      ({ readGateOpen }: { readGateOpen: boolean }) =>
        useUsageTransientRecovery({
          readGateOpen,
          usageError: true,
          usageErrorTransient: true,
          refetch,
        }),
      { initialProps: { readGateOpen: false } }
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        queryRetryDelay(0) + queryRetryDelay(1) + queryRetryDelay(2)
      );
    });
    expect(refetch).not.toHaveBeenCalled();
    expect(result.current.usageRecoveryExhausted).toBe(false);

    rerender({ readGateOpen: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(queryRetryDelay(0));
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
