import { SESSION_LIMIT_STALE_DISPLAY_AFTER_MS } from "@repo/app/session-limits/lib/freshness";
import {
  SESSION_LIMIT_SOURCES,
  SessionLimitsStatus,
} from "@repo/app/session-limits/types";
import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionLimitsSnapshot } from "../../../shared/session-limits-channel";
import { useSessionLimits } from "../use-session-limits";

const EXPECTED_REFRESH_MS = SESSION_LIMIT_STALE_DISPLAY_AFTER_MS / 2;

const NOW = new Date("2026-08-22T12:00:00.000Z");

const SNAPSHOT: SessionLimitsSnapshot = {
  fiveHour: { utilization: 42, resetsAt: "2026-08-22T15:00:00.000Z" },
  sevenDay: { utilization: 70, resetsAt: "2026-08-24T12:00:00.000Z" },
  sevenDayOpus: null,
  sevenDaySonnet: null,
  extraUsage: null,
  fetchedAt: NOW.toISOString(),
  source: SESSION_LIMIT_SOURCES.UsageApi,
};

const SUPERSEDED_SNAPSHOT: SessionLimitsSnapshot = {
  ...SNAPSHOT,
  fiveHour: { utilization: 99, resetsAt: "2026-08-22T15:00:00.000Z" },
};

describe("useSessionLimits — the four states it keeps distinct", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stays LOADING while the snapshot is still in flight", async () => {
    installBridge(vi.fn(() => new Promise<SessionLimitsSnapshot | null>(noop)));

    const { result } = renderHook(() => useSessionLimits());

    expect(result.current.status).toBe(SessionLimitsStatus.Loading);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS * 3);
    });
    expect(result.current.status).toBe(SessionLimitsStatus.Loading);
  });

  it("resolves to READY carrying the snapshot it was handed", async () => {
    installBridge(vi.fn(() => Promise.resolve(SNAPSHOT)));

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();

    expect(result.current.status).toBe(SessionLimitsStatus.Ready);
    expect(result.current).toEqual({
      status: SessionLimitsStatus.Ready,
      limits: SNAPSHOT,
    });
  });

  it("keeps a measured zero READY rather than folding it into UNAVAILABLE", async () => {
    const zeroed: SessionLimitsSnapshot = {
      ...SNAPSHOT,
      fiveHour: {
        utilization: 0,
        resetsAt: SNAPSHOT.fiveHour?.resetsAt ?? null,
      },
      sevenDay: null,
    };
    installBridge(vi.fn(() => Promise.resolve(zeroed)));

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();

    expect(result.current).toEqual({
      status: SessionLimitsStatus.Ready,
      limits: zeroed,
    });
  });

  it("resolves to UNAVAILABLE when there is no bridge at all", async () => {
    vi.stubGlobal("desktopApi", undefined);

    const { result } = renderHook(() => useSessionLimits());

    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS * 2);
    });
    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
  });

  it("resolves to UNAVAILABLE when the bridge is present but cannot serve limits", async () => {
    vi.stubGlobal("desktopApi", {});

    const { result } = renderHook(() => useSessionLimits());

    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS);
    });
    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
  });

  it("resolves to UNAVAILABLE on a resolved-null snapshot", async () => {
    installBridge(vi.fn(() => Promise.resolve(null)));

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();

    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
  });

  it("resolves to UNAVAILABLE when the call rejects", async () => {
    installBridge(
      vi.fn(() => Promise.reject(new Error("ipc handler unavailable")))
    );

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();

    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
  });
});

describe("useSessionLimits — refresh cadence", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("re-reads at half the display-freshness horizon, and not before", async () => {
    const getSessionLimits = vi.fn(() => Promise.resolve(SNAPSHOT));
    installBridge(getSessionLimits);

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();
    expect(getSessionLimits).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS - 1);
    });
    expect(getSessionLimits).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(getSessionLimits).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS);
    });
    expect(getSessionLimits).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe(SessionLimitsStatus.Ready);
  });

  it("publishes each refresh rather than pinning the mount snapshot", async () => {
    const responses = [SNAPSHOT, null];
    let call = 0;
    installBridge(
      vi.fn(() =>
        Promise.resolve(responses[Math.min(call++, responses.length - 1)])
      )
    );

    const { result } = renderHook(() => useSessionLimits());
    await flushLoad();
    expect(result.current.status).toBe(SessionLimitsStatus.Ready);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS);
    });
    expect(result.current.status).toBe(SessionLimitsStatus.Unavailable);
  });
});

describe("useSessionLimits — teardown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stops re-reading once the consumer unmounts", async () => {
    const getSessionLimits = vi.fn(() => Promise.resolve(SNAPSHOT));
    installBridge(getSessionLimits);

    const { unmount } = renderHook(() => useSessionLimits());
    await flushLoad();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS);
    });
    expect(getSessionLimits).toHaveBeenCalledTimes(2);

    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(EXPECTED_REFRESH_MS * 5);
    });
    expect(getSessionLimits).toHaveBeenCalledTimes(2);
  });

  it("discards a late RESOLUTION from an effect that was already cleaned up", async () => {
    const pending: Deferred[] = [];
    installBridge(collectDeferred(pending));

    const { result } = renderHook(() => useSessionLimits(), {
      wrapper: StrictMode,
    });

    expect(pending).toHaveLength(2);

    await act(async () => {
      pending[1].resolve(SNAPSHOT);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({
      status: SessionLimitsStatus.Ready,
      limits: SNAPSHOT,
    });

    await act(async () => {
      pending[0].resolve(SUPERSEDED_SNAPSHOT);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({
      status: SessionLimitsStatus.Ready,
      limits: SNAPSHOT,
    });
  });

  it("discards a late REJECTION from an effect that was already cleaned up", async () => {
    const pending: Deferred[] = [];
    installBridge(collectDeferred(pending));

    const { result } = renderHook(() => useSessionLimits(), {
      wrapper: StrictMode,
    });
    expect(pending).toHaveLength(2);

    await act(async () => {
      pending[1].resolve(SNAPSHOT);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.status).toBe(SessionLimitsStatus.Ready);

    await act(async () => {
      pending[0].reject(new Error("ipc handler unavailable"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current).toEqual({
      status: SessionLimitsStatus.Ready,
      limits: SNAPSHOT,
    });
  });
});

type Deferred = {
  promise: Promise<SessionLimitsSnapshot | null>;
  resolve: (value: SessionLimitsSnapshot | null) => void;
  reject: (reason: unknown) => void;
};

function noop(): void {
  return;
}

function createDeferred(): Deferred {
  const handle: {
    settle?: (value: SessionLimitsSnapshot | null) => void;
    fail?: (reason: unknown) => void;
  } = {};
  const promise = new Promise<SessionLimitsSnapshot | null>(
    (resolve, reject) => {
      handle.settle = resolve;
      handle.fail = reject;
    }
  );
  return {
    promise,
    resolve: (value) => handle.settle?.(value),
    reject: (reason) => handle.fail?.(reason),
  };
}

function collectDeferred(
  pending: Deferred[]
): () => Promise<SessionLimitsSnapshot | null> {
  return vi.fn(() => {
    const deferred = createDeferred();
    pending.push(deferred);
    return deferred.promise;
  });
}

function installBridge(
  getSessionLimits: () => Promise<SessionLimitsSnapshot | null>
): void {
  vi.stubGlobal("desktopApi", { getSessionLimits });
}

function flushLoad(): Promise<void> {
  return act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}
