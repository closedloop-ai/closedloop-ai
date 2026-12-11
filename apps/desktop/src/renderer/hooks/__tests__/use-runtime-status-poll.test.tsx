import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudReadDeadLetteredBasis,
  CloudSyncBacklogState,
} from "../../../shared/cloud-read-readiness-contract";
import {
  SYNC_LANE_IDS,
  SyncLaneDeadLetteredBasis,
  SyncLaneDrainState,
  SyncLaneId,
} from "../../../shared/sync-burndown-contract";
import { describeUndeliverableItems } from "../../components/import-progress-display";
import {
  type CloudSyncProgress,
  describeCloudSyncStatus,
  useCloudSyncBacklog,
  useCloudSyncProgress,
} from "../use-cloud-sync-progress";
import {
  useIngestProgress,
  useMaintenanceProgress,
} from "../use-ingest-progress";

describe("shared runtime-status poll", () => {
  let getRuntimeStatus: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    getRuntimeStatus = vi.fn(() =>
      Promise.resolve({
        ingest: { byHarness: [], total: 0, preparing: true, complete: false },
        maintenance: { active: true, phase: "rebuild" },
      })
    );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("polls once per interval no matter how many hooks are active", async () => {
    const { unmount } = renderHook(() => {
      useIngestProgress(true);
      useMaintenanceProgress(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(3);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(3);
  });

  it("stops polling when the only active hook deactivates", async () => {
    const { rerender, unmount } = renderHook(
      ({ active }: { active: boolean }) => useIngestProgress(active),
      { initialProps: { active: true } }
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);

    rerender({ active: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("polls once per interval when the active hooks live in different modules", async () => {
    const { unmount } = renderHook(() => {
      useIngestProgress(true);
      useCloudSyncProgress(true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(3);
    unmount();
  });

  it("keeps polling until the last subscriber leaves, across modules", async () => {
    const ingest = renderHook(() => useIngestProgress(true));
    const cloudSync = renderHook(() => useCloudSyncProgress(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);

    ingest.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);

    cloudSync.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);
  });
});

describe("useCloudSyncProgress live updates", () => {
  let getRuntimeStatus: ReturnType<typeof vi.fn>;

  const cloudSync = (pendingBackfillSessions: number): CloudSyncProgress => ({
    identified: true,
    pendingBackfillSessions,
    pendingIncrementalSessions: 0,
    backfilling: pendingBackfillSessions > 0,
    caughtUp: pendingBackfillSessions === 0,
    deadLetteredSessions: 0,
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reflects each poll's payload rather than pinning the mount snapshot", async () => {
    vi.useFakeTimers();
    const payloads = [cloudSync(500), cloudSync(250), cloudSync(0)];
    let call = 0;
    getRuntimeStatus = vi.fn(() =>
      Promise.resolve({ cloudSync: payloads[Math.min(call++, 2)] })
    );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });

    const { result, unmount } = renderHook(() => useCloudSyncProgress(true));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current?.pendingBackfillSessions).toBe(500);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current?.pendingBackfillSessions).toBe(250);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current?.pendingBackfillSessions).toBe(0);
    expect(result.current?.caughtUp).toBe(true);

    unmount();
  });

  it("does not poll while inactive", async () => {
    vi.useFakeTimers();
    getRuntimeStatus = vi.fn(() =>
      Promise.resolve({ cloudSync: cloudSync(0) })
    );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });

    const { result, unmount } = renderHook(() => useCloudSyncProgress(false));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(getRuntimeStatus).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
    unmount();
  });
});

function fullLaneSet(
  overrides: Partial<Record<SyncLaneId, Record<string, unknown>>> = {}
): readonly Record<string, unknown>[] {
  return SYNC_LANE_IDS.map((lane) => ({
    lane,
    state: SyncLaneDrainState.Drained,
    itemsRemaining: 0,
    itemsRemainingIsLowerBound: false,
    deadLetteredCount: 0,
    unmeasuredRows: 0,
    ...overrides[lane],
  }));
}

describe("useCloudSyncBacklog", () => {
  let getRuntimeStatus: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function installRuntimeStatus(status: unknown): void {
    getRuntimeStatus = vi.fn(() => Promise.resolve(status));
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });
  }

  it("resolves the live cloudReadReadiness payload into the whole-app backlog", async () => {
    installRuntimeStatus({
      cloudReadReadiness: {
        sampledAtIso: "2026-08-10T12:00:00.000Z",
        importComplete: true,
        lanes: fullLaneSet({
          [SyncLaneId.ComponentInventory]: {
            state: SyncLaneDrainState.Draining,
            itemsRemaining: 2985,
          },
        }),
      },
    });
    const { result } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Outstanding);
    expect(result.current.itemsRemaining).toBe(2985);
  });

  it("returns the unknown backlog — never a drained one — when the field is absent", async () => {
    installRuntimeStatus({ cloudSync: { identified: true, caughtUp: true } });
    const { result } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Unknown);
    expect(result.current.itemsRemaining).toBeNull();
  });

  it("returns the unknown backlog before the first poll resolves", () => {
    installRuntimeStatus({});
    const { result } = renderHook(() => useCloudSyncBacklog(true));
    expect(result.current.state).toBe(CloudSyncBacklogState.Unknown);
  });
});

describe("useCloudSyncBacklog — malformed readiness payloads", () => {
  let getRuntimeStatus: ReturnType<typeof vi.fn>;

  const DRAINED_PAYLOAD = {
    sampledAtIso: "2026-08-10T12:00:00.000Z",
    importComplete: true,
    lanes: fullLaneSet(),
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function installPayloads(payloads: readonly unknown[]): void {
    let call = 0;
    getRuntimeStatus = vi.fn(() =>
      Promise.resolve(payloads[Math.min(call++, payloads.length - 1)])
    );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });
  }

  it("drops a drained claim it can no longer verify, and still feeds the hooks behind it", async () => {
    installPayloads([
      {
        cloudReadReadiness: DRAINED_PAYLOAD,
        ingest: { byHarness: [], total: 10, processed: 4, complete: false },
      },
      {
        cloudReadReadiness: {},
        ingest: { byHarness: [], total: 10, processed: 9, complete: false },
      },
    ]);

    const { result, unmount } = renderHook(() => ({
      backlog: useCloudSyncBacklog(true),
      ingest: useIngestProgress(true),
    }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.backlog.state).toBe(CloudSyncBacklogState.Drained);
    expect(result.current.ingest?.processed).toBe(4);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.backlog.state).toBe(CloudSyncBacklogState.Unknown);
    expect(result.current.ingest?.processed).toBe(9);

    unmount();
  });

  it("rejects a snapshot whose counts are not real counts", async () => {
    installPayloads([
      {
        cloudReadReadiness: {
          ...DRAINED_PAYLOAD,
          lanes: [{ ...DRAINED_PAYLOAD.lanes[0], deadLetteredCount: -3 }],
        },
      },
    ]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Unknown);
    expect(result.current.deadLetteredCount).toBe(0);
    unmount();
  });

  it("accepts the same snapshot once its counts are real", async () => {
    installPayloads([{ cloudReadReadiness: DRAINED_PAYLOAD }]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Drained);
    unmount();
  });

  it("degrades an unlabelled dead-letter count to unmeasured without blocking the drain", async () => {
    installPayloads([{ cloudReadReadiness: DRAINED_PAYLOAD }]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.deadLetteredBasis).toBe(
      CloudReadDeadLetteredBasis.Unmeasured
    );
    expect(result.current.state).toBe(CloudSyncBacklogState.Drained);
    unmount();
  });

  it("labels the total measured once the payload says what each lane counted", async () => {
    installPayloads([
      {
        cloudReadReadiness: {
          ...DRAINED_PAYLOAD,
          lanes: fullLaneSet(
            Object.fromEntries(
              SYNC_LANE_IDS.map((lane) => [
                lane,
                {
                  deadLetteredBasis: SyncLaneDeadLetteredBasis.QueueStatusCount,
                },
              ])
            )
          ),
        },
      },
    ]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.deadLetteredBasis).toBe(
      CloudReadDeadLetteredBasis.Measured
    );
    unmount();
  });

  it("refuses to call one drained lane a drained machine", async () => {
    installPayloads([
      {
        cloudReadReadiness: {
          ...DRAINED_PAYLOAD,
          lanes: DRAINED_PAYLOAD.lanes.slice(0, 1),
        },
      },
    ]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Unknown);
    unmount();
  });

  it("rejects a payload that repeats a lane instead of double-counting it", async () => {
    const duplicated = fullLaneSet({
      [SyncLaneId.ComponentInventory]: {
        state: SyncLaneDrainState.Draining,
        itemsRemaining: 7,
      },
    });
    installPayloads([
      {
        cloudReadReadiness: {
          ...DRAINED_PAYLOAD,
          lanes: [...duplicated.slice(0, 4), duplicated[3]],
        },
      },
    ]);
    const { result, unmount } = renderHook(() => useCloudSyncBacklog(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toBe(CloudSyncBacklogState.Unknown);
    expect(result.current.itemsRemaining).toBeNull();
    unmount();
  });
});

describe("the undeliverable-items sentence across one poll", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function statusWithSessionDeadLetters(count: number) {
    return {
      cloudSync: {
        identified: true,
        pendingBackfillSessions: 0,
        pendingIncrementalSessions: 0,
        backfilling: false,
        caughtUp: true,
        deadLetteredSessions: count,
      },
      cloudReadReadiness: {
        sampledAtIso: "2026-08-10T12:00:00.000Z",
        importComplete: true,
        lanes: fullLaneSet(
          count > 0
            ? {
                [SyncLaneId.SessionMetadata]: {
                  state: SyncLaneDrainState.DrainedWithDeadLetters,
                  deadLetteredCount: count,
                },
              }
            : {}
        ),
      },
    };
  }

  it("repaints the cell on the next sample once the row clears", async () => {
    vi.useFakeTimers();
    const getRuntimeStatus = vi
      .fn()
      .mockResolvedValueOnce(statusWithSessionDeadLetters(1))
      .mockResolvedValue(statusWithSessionDeadLetters(0));
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });
    const { result, unmount } = renderHook(() =>
      describeCloudSyncStatus(
        useCloudSyncProgress(true),
        useCloudSyncBacklog(true)
      )
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.detail).toBe(describeUndeliverableItems(1));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);
    expect(result.current.detail).not.toContain(describeUndeliverableItems(1));
    expect(result.current).toMatchObject({
      label: "Up to date",
      tone: "success",
    });
    unmount();
  });
});
