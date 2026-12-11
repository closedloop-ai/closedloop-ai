import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  type TranscriptSyncStatusSnapshot,
} from "../../../shared/transcript-sync-status-contract";
import {
  TRANSCRIPT_SYNC_BACKOFF_MAX_MS,
  TRANSCRIPT_SYNC_POLL_MS,
  useTranscriptSyncStatus,
} from "../use-transcript-sync-status";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

const SNAPSHOT: TranscriptSyncStatusSnapshot = {
  enabled: true,
  online: true,
  tierGate: TranscriptEgressGate.Allowed,
  storeReady: true,
  computeTargetId: null,
  statusCounts: emptyTranscriptStatusCounts(),
};

function installDesktopApi(
  getTranscriptSyncStatus: (() => Promise<TranscriptSyncStatusSnapshot>) | null
): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: getTranscriptSyncStatus ? { getTranscriptSyncStatus } : {},
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
    return;
  }
  Reflect.deleteProperty(window, "desktopApi");
});

describe("useTranscriptSyncStatus (ISS-4716)", () => {
  it("starts on loading and settles on the snapshot", async () => {
    const read = vi.fn(() => Promise.resolve(SNAPSHOT));
    installDesktopApi(read);

    const { result } = renderHook(() => useTranscriptSyncStatus());
    expect(result.current).toEqual({ state: "loading" });

    await flush();
    expect(result.current).toEqual({ state: "ready", snapshot: SNAPSHOT });
  });

  it("keeps polling on the normal cadence", async () => {
    const read = vi.fn(() => Promise.resolve(SNAPSHOT));
    installDesktopApi(read);

    renderHook(() => useTranscriptSyncStatus());
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(2);

    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("clears its timer on unmount", async () => {
    const read = vi.fn(() => Promise.resolve(SNAPSHOT));
    installDesktopApi(read);

    const { unmount } = renderHook(() => useTranscriptSyncStatus());
    await flush();
    const callsBeforeUnmount = read.mock.calls.length;

    unmount();
    await advance(TRANSCRIPT_SYNC_POLL_MS * 4);

    expect(read).toHaveBeenCalledTimes(callsBeforeUnmount);
  });

  it("reports unavailable and stops when there is no bridge to call", async () => {
    installDesktopApi(null);

    const { result } = renderHook(() => useTranscriptSyncStatus());
    await flush();
    expect(result.current).toEqual({ state: "unavailable" });

    await advance(TRANSCRIPT_SYNC_BACKOFF_MAX_MS * 3);
    expect(result.current).toEqual({ state: "unavailable" });
  });

  it("reports unavailable on a rejected read but RECOVERS on a later poll", async () => {
    const read = vi
      .fn<() => Promise<TranscriptSyncStatusSnapshot>>()
      .mockRejectedValueOnce(new Error("db-host busy"))
      .mockResolvedValue(SNAPSHOT);
    installDesktopApi(read);

    const { result } = renderHook(() => useTranscriptSyncStatus());
    await flush();
    expect(result.current).toEqual({ state: "unavailable" });

    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(result.current).toEqual({ state: "ready", snapshot: SNAPSHOT });
  });

  it("backs off on repeated failures and resets after a success", async () => {
    const read = vi
      .fn<() => Promise<TranscriptSyncStatusSnapshot>>()
      .mockRejectedValue(new Error("db-host busy"));
    installDesktopApi(read);

    renderHook(() => useTranscriptSyncStatus());
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    await advance(TRANSCRIPT_SYNC_POLL_MS - 1);
    expect(read).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(read).toHaveBeenCalledTimes(2);

    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(2);
    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(3);

    read.mockResolvedValue(SNAPSHOT);
    await advance(TRANSCRIPT_SYNC_POLL_MS * 4);
    const afterRecovery = read.mock.calls.length;
    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(afterRecovery + 1);
  });

  it("never overlaps reads when one outlives the poll period", async () => {
    let release: ((snapshot: TranscriptSyncStatusSnapshot) => void) | undefined;
    const read = vi.fn(
      () =>
        new Promise<TranscriptSyncStatusSnapshot>((resolve) => {
          release = resolve;
        })
    );
    installDesktopApi(read);

    renderHook(() => useTranscriptSyncStatus());
    await flush();
    expect(read).toHaveBeenCalledTimes(1);

    await advance(TRANSCRIPT_SYNC_POLL_MS * 5);
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => {
      release?.(SNAPSHOT);
      await Promise.resolve();
    });
    await advance(TRANSCRIPT_SYNC_POLL_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
