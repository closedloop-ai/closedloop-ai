import {
  type AgentSessionUsageSummary,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IngestProgress } from "../../../hooks/use-ingest-progress";
import {
  deriveSessionsAvailability,
  isImportSettled,
  isLocalImportInProgress,
  resolveLocalSummaryCardsProps,
  resolveSummaryCardsErrored,
  type SessionsDisplayState,
  useSessionsImportProgress,
} from "../sessions-summary-cards-state";

const status = (ingest: IngestProgress) => ({ ingest });

const importing: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 3,
  preparing: false,
  complete: false,
};
const complete: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 7,
  preparing: false,
  complete: true,
};
const timedOut: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 3,
  preparing: false,
  complete: false,
  timedOut: true,
};
const retriesExhausted: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 3,
  preparing: false,
  complete: false,
  retriesExhausted: true,
};
const countedButNotComplete: IngestProgress = {
  byHarness: [],
  total: 7,
  processed: 7,
  preparing: false,
  complete: false,
};

describe("deriveSessionsAvailability", () => {
  it("flags an unhydrated local source as unavailable AND syncing (not errored)", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "unavailable",
        isListError: false,
        isListLoadingError: false,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: true,
      isTableLoading: false,
    });
  });

  it("errored read wins over syncing — unavailable but NOT syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "unavailable",
        isListError: true,
        isListLoadingError: true,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("a settled errored read (source ready) is unavailable, not syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListLoadingError: true,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("a TRANSIENT errored read (source ready) is unavailable AND syncing, not errored", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListErrorTransient: true,
        isListErrorTransientSource: true,
        isListLoadingError: true,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: true,
      isTableLoading: false,
    });
  });

  it("a PERSISTENT errored read (source ready) is unavailable, NOT syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListErrorTransient: false,
        isListLoadingError: true,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("a PERSISTENT refetch failure over a succeeded read is neither unavailable nor syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListErrorTransient: false,
        isListLoadingError: false,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: false,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("a TRANSIENT refetch failure over a succeeded read stays unavailable AND syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListErrorTransient: true,
        isListErrorTransientSource: true,
        isListLoadingError: false,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: true,
      isTableLoading: false,
    });
  });

  it("a WEDGED transient refetch (retries exhausted) is unavailable and NOT syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: true,
        isListErrorTransient: false,
        isListErrorTransientSource: true,
        isListLoadingError: false,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: true,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("a ready, non-errored source is neither unavailable nor syncing", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: false,
        isListLoadingError: false,
        isListLoading: false,
      })
    ).toEqual({
      isUnavailable: false,
      isSyncing: false,
      isTableLoading: false,
    });
  });

  it("marks the table loading while starting or the list read is loading", () => {
    expect(
      deriveSessionsAvailability({
        displayState: "starting",
        isListError: false,
        isListLoadingError: false,
        isListLoading: false,
      }).isTableLoading
    ).toBe(true);
    expect(
      deriveSessionsAvailability({
        displayState: "ready",
        isListError: false,
        isListLoadingError: false,
        isListLoading: true,
      }).isTableLoading
    ).toBe(true);
  });
});

describe("useSessionsImportProgress polling bound", () => {
  let getRuntimeStatus: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function installRuntimeStatus(payloads: IngestProgress[]): void {
    let call = 0;
    getRuntimeStatus = vi.fn(() =>
      Promise.resolve(status(payloads[Math.min(call++, payloads.length - 1)]))
    );
    Object.defineProperty(window, "desktopApi", {
      configurable: true,
      value: { getRuntimeStatus },
      writable: true,
    });
  }

  it("keeps polling while the import is in progress", async () => {
    installRuntimeStatus([importing, importing, importing]);
    const { result, unmount } = renderHook(() =>
      useSessionsImportProgress(true)
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(result.current?.complete).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(2);

    unmount();
  });

  it("stops polling once the import completes (does not poll forever)", async () => {
    installRuntimeStatus([importing, complete]);
    const { result, unmount } = renderHook(() =>
      useSessionsImportProgress(true)
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const callsAtCompletion = getRuntimeStatus.mock.calls.length;
    expect(result.current?.complete).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(callsAtCompletion);
    expect(result.current?.complete).toBe(true);

    unmount();
  });

  it("never polls while disabled (Local mode)", async () => {
    installRuntimeStatus([importing]);
    const { result, unmount } = renderHook(() =>
      useSessionsImportProgress(false)
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getRuntimeStatus).not.toHaveBeenCalled();
    expect(result.current).toBeNull();

    unmount();
  });

  it("stops polling once the import times out (a wedged harness is terminal)", async () => {
    installRuntimeStatus([timedOut, timedOut, timedOut]);
    const { unmount } = renderHook(() => useSessionsImportProgress(true));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const callsAtTimeout = getRuntimeStatus.mock.calls.length;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getRuntimeStatus).toHaveBeenCalledTimes(callsAtTimeout);

    unmount();
  });
});

describe("isLocalImportInProgress", () => {
  it("is true while a real import is advancing", () => {
    expect(isLocalImportInProgress(importing)).toBe(true);
  });

  it("is true during the pre-scan preparing phase", () => {
    expect(
      isLocalImportInProgress({
        byHarness: [],
        total: 0,
        processed: 0,
        preparing: true,
        complete: false,
      })
    ).toBe(true);
  });

  it("is false once a timed-out import gives up, even though processed < total", () => {
    expect(isLocalImportInProgress(timedOut)).toBe(false);
  });

  it("is false once a spent retry budget gives up, even though processed < total", () => {
    expect(isLocalImportInProgress(retriesExhausted)).toBe(false);
  });

  it("is false when the runtime is not yet up (null)", () => {
    expect(isLocalImportInProgress(null)).toBe(false);
  });
});

describe("isImportSettled", () => {
  it("is true once the boot import reports complete", () => {
    expect(isImportSettled(complete)).toBe(true);
  });

  it("is true once a wedged harness times out (watchdog gave up)", () => {
    expect(isImportSettled(timedOut)).toBe(true);
  });

  it("is true once the retry budget is spent (the import settled, unfinished)", () => {
    expect(isImportSettled(retriesExhausted)).toBe(true);
  });

  it("is FALSE when processed>=total but complete is still false (quarantine count not yet landed)", () => {
    expect(isImportSettled(countedButNotComplete)).toBe(false);
  });

  it("is false while an import is still advancing", () => {
    expect(isImportSettled(importing)).toBe(false);
  });
});

describe("resolveLocalSummaryCardsProps", () => {
  const localTotals: AgentSessionUsageSummary = {
    viewerScope: AgentSessionViewerScope.Organization,
    totalSessions: 5,
    earliestSessionAt: null,
    latestSessionAt: null,
    totalInputTokens: 10,
    totalOutputTokens: 2,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 1,
    subscriptionEstimatedCost: 0,
    apiEstimatedCost: 1,
    byUser: [],
    byModel: [],
    byHarness: [],
    byRepository: [],
    lastSyncTargets: [],
  };

  it("passes no local fallback/skeleton signal in Local mode (single-source path)", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: false,
      canFetchAuxiliaryData: true,
      localUsageData: localTotals,
      localUsageIsError: false,
      ingestProgress: importing,
    });
    expect(props).toEqual({
      localUsage: undefined,
      isLocalError: false,
      alwaysAvailableLoading: false,
      importInProgress: false,
      couldNotImportLabel: null,
    });
  });

  it("ISS-4444 (codex P2): surfaces the quarantine count in LOCAL mode too (signed-out/offline users)", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: false,
      canFetchAuxiliaryData: false,
      localUsageData: localTotals,
      localUsageIsError: false,
      ingestProgress: { ...complete, quarantinedCount: 3 },
    });
    expect(props.couldNotImportLabel).toBe("3 transcripts couldn't be read");
    expect(props.alwaysAvailableLoading).toBe(false);
    expect(props.importInProgress).toBe(false);
    expect(props.localUsage).toBeUndefined();
  });

  it("flags a genuine import as importInProgress (drives the 'Importing your history' caption)", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: true,
      canFetchAuxiliaryData: true,
      localUsageData: undefined,
      localUsageIsError: false,
      ingestProgress: importing,
    });
    expect(props.alwaysAvailableLoading).toBe(true);
    expect(props.importInProgress).toBe(true);
  });

  it("skeletons a plain pending fallback WITHOUT claiming an import (neutral 'Loading…')", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: true,
      canFetchAuxiliaryData: true,
      localUsageData: undefined,
      localUsageIsError: false,
      ingestProgress: null,
    });
    expect(props.alwaysAvailableLoading).toBe(true);
    expect(props.importInProgress).toBe(false);
  });

  it("dashes (not spins) on a terminal local error — importInProgress false even mid-import", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: true,
      canFetchAuxiliaryData: true,
      localUsageData: undefined,
      localUsageIsError: true,
      ingestProgress: importing,
    });
    expect(props.isLocalError).toBe(true);
    expect(props.alwaysAvailableLoading).toBe(false);
    expect(props.importInProgress).toBe(false);
  });

  it("settles to the local totals with no loading once the read resolves and no import runs", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: true,
      canFetchAuxiliaryData: true,
      localUsageData: localTotals,
      localUsageIsError: false,
      ingestProgress: null,
    });
    expect(props.localUsage).toBe(localTotals);
    expect(props.alwaysAvailableLoading).toBe(false);
    expect(props.importInProgress).toBe(false);
  });

  it("surfaces the quarantined count so the cards can honestly say N couldn't import", () => {
    const props = resolveLocalSummaryCardsProps({
      isCloudMode: true,
      canFetchAuxiliaryData: true,
      localUsageData: localTotals,
      localUsageIsError: false,
      ingestProgress: { ...complete, quarantinedCount: 4 },
    });
    expect(props.importInProgress).toBe(false);
    expect(props.couldNotImportLabel).toBe("4 transcripts couldn't be read");
  });
});

describe("resolveSummaryCardsErrored", () => {
  const ready: SessionsDisplayState = "ready";
  const unavailable: SessionsDisplayState = "unavailable";

  it("errors when the local source is unavailable, regardless of the metric read", () => {
    expect(
      resolveSummaryCardsErrored({
        displayState: unavailable,
        metricReadErrored: false,
        hasSummaryUsage: true,
      })
    ).toBe(true);
    expect(
      resolveSummaryCardsErrored({
        displayState: unavailable,
        metricReadErrored: true,
        hasSummaryUsage: false,
      })
    ).toBe(true);
  });

  it("errors on an initial metric-read failure with no data (dash the cards, never render false zeroes)", () => {
    expect(
      resolveSummaryCardsErrored({
        displayState: ready,
        metricReadErrored: true,
        hasSummaryUsage: false,
      })
    ).toBe(true);
  });

  it("does NOT error on a refetch failure that still holds last-good usage", () => {
    expect(
      resolveSummaryCardsErrored({
        displayState: ready,
        metricReadErrored: true,
        hasSummaryUsage: true,
      })
    ).toBe(false);
  });

  it("does NOT error on a healthy ready read", () => {
    expect(
      resolveSummaryCardsErrored({
        displayState: ready,
        metricReadErrored: false,
        hasSummaryUsage: true,
      })
    ).toBe(false);
    expect(
      resolveSummaryCardsErrored({
        displayState: ready,
        metricReadErrored: false,
        hasSummaryUsage: false,
      })
    ).toBe(false);
  });

  it("does NOT error while the source is still starting with no metric failure", () => {
    expect(
      resolveSummaryCardsErrored({
        displayState: "starting",
        metricReadErrored: false,
        hasSummaryUsage: false,
      })
    ).toBe(false);
  });
});
