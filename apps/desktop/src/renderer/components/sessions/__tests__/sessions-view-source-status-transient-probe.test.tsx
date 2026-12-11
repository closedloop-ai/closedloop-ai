import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../../shared/local-session-source-status";
import { useLocalSessionSourceStatus } from "../sessions-view-source-status";

const RETRY_DELAY_MS = 750;

function installProbe(): {
  probe: ReturnType<typeof vi.fn>;
  resolveReady: () => void;
  rejectAll: () => void;
  deferNext: () => void;
  settleDeferred: (outcome: "ready" | "reject") => void;
} {
  let mode: "ready" | "reject" | "defer" = "ready";
  let settlePending: ((outcome: "ready" | "reject") => void) | null = null;
  const readyPayload = {
    localSessionSourceStatus: LOCAL_SESSION_SOURCE_STATUSES.ready,
  };
  const probe = vi.fn(() => {
    if (mode === "defer") {
      mode = "ready";
      return new Promise((resolve, reject) => {
        settlePending = (outcome) => {
          settlePending = null;
          if (outcome === "reject") {
            reject(new Error("probe failed"));
            return;
          }
          resolve(readyPayload);
        };
      });
    }
    if (mode === "reject") {
      return Promise.reject(new Error("probe failed"));
    }
    return Promise.resolve(readyPayload);
  });
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getAgentMonitorUrl: probe, onDbChanged: vi.fn(() => undefined) },
  });
  return {
    deferNext: () => {
      mode = "defer";
    },
    probe,
    rejectAll: () => {
      mode = "reject";
    },
    resolveReady: () => {
      mode = "ready";
    },
    settleDeferred: (outcome) => {
      if (!settlePending) {
        throw new Error("settleDeferred called with no deferred probe pending");
      }
      settlePending(outcome);
    },
  };
}

let desktopApiDescriptor: PropertyDescriptor | undefined;

describe("useLocalSessionSourceStatus transient probe rejection (ISS-4840)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    desktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    if (desktopApiDescriptor) {
      Object.defineProperty(window, "desktopApi", desktopApiDescriptor);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
    desktopApiDescriptor = undefined;
  });

  it("holds the healthy ready status through a single transient rejection at focus time", async () => {
    const { probe, rejectAll } = installProbe();
    const { result } = renderHook(() => useLocalSessionSourceStatus());

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);
    const callsAfterMount = probe.mock.calls.length;

    rejectAll();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);
    expect(probe.mock.calls.length).toBeGreaterThan(callsAfterMount);
  });

  it("recovers to ready when the bounded re-probe succeeds", async () => {
    const { rejectAll, resolveReady } = installProbe();
    const { result } = renderHook(() => useLocalSessionSourceStatus());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);

    rejectAll();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    resolveReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    });

    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);
  });

  it("still reports unavailable when the bounded re-probe also rejects", async () => {
    const { rejectAll } = installProbe();
    const { result } = renderHook(() => useLocalSessionSourceStatus());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);

    rejectAll();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    });

    expect(result.current.status).toBe(
      LOCAL_SESSION_SOURCE_STATUSES.unavailable
    );
  });

  it("counts one return-to-window as a single incident when focus and visibilitychange both reject", async () => {
    const { rejectAll, resolveReady } = installProbe();
    const { result } = renderHook(() => useLocalSessionSourceStatus());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);

    rejectAll();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);

    resolveReady();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RETRY_DELAY_MS);
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);
  });

  it("still issues a fresh probe while one is in flight, so a wedged mount probe can heal (ISS-4772)", async () => {
    const { probe, deferNext } = installProbe();
    deferNext();
    const { result } = renderHook(() => useLocalSessionSourceStatus());
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.starting);
    const callsWhileWedged = probe.mock.calls.length;

    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(probe.mock.calls.length).toBeGreaterThan(callsWhileWedged);
    expect(result.current.status).toBe(LOCAL_SESSION_SOURCE_STATUSES.ready);
  });

  it("downgrades a never-ready (starting) source on the first rejection", async () => {
    const { rejectAll } = installProbe();
    rejectAll();
    const { result } = renderHook(() => useLocalSessionSourceStatus());

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.status).toBe(
      LOCAL_SESSION_SOURCE_STATUSES.unavailable
    );
  });
});
