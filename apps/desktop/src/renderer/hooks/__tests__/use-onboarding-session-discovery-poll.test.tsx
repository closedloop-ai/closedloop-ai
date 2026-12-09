import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SESSION_SOURCE_STATUSES } from "../../../shared/local-session-source-status";
import {
  ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
  OnboardingHarness,
  OnboardingInventoryCompleteness,
  OnboardingInventoryStatus,
} from "../../../shared/onboarding-local-state-contract";
import {
  ANALYSIS_ETA_CONTRACT_VERSION,
  AnalysisEtaKind,
} from "../../../shared/transcript-analysis-eta-contract";
import { BOOT_IMPORT_STORE_POLL_MS } from "../boot-import-store-poll";
import type { IngestProgress } from "../use-ingest-progress";
import type { OnboardingLocalStateRead } from "../use-onboarding-local-state";
import { useOnboardingSessionDiscovery } from "../use-onboarding-session-discovery";

const HARNESS = OnboardingHarness.Claude;

const STORE_READS = [0, 3, 7, 10];
const SESSIONS_FOUND = 10;

type UsageStubCall = { sessionCount: number };

let usageCalls = 0;
let storeReads: number[] = [];

const stubs = vi.hoisted(() => ({
  ingest: null as IngestProgress | null,
  localState: { state: "loading" } as OnboardingLocalStateRead,
}));

vi.mock("../use-onboarding-local-state", () => ({
  useOnboardingLocalState: () => stubs.localState,
}));
vi.mock("../use-ingest-progress", () => ({
  useIngestProgress: () => stubs.ingest,
}));
vi.mock("../../components/sessions/sessions-view-source-status", () => ({
  useLocalSessionSourceStatus: () => ({
    recheck: () => undefined,
    status: LOCAL_SESSION_SOURCE_STATUSES.ready,
  }),
}));

function readyState(): OnboardingLocalStateRead {
  return {
    snapshot: {
      analysisEta: {
        contractVersion: ANALYSIS_ETA_CONTRACT_VERSION,
        inventoryRevision: 1,
        kind: AnalysisEtaKind.Calculating,
      },
      contractVersion: ONBOARDING_LOCAL_STATE_CONTRACT_VERSION,
      inventory: {
        attributableRawBytes: 1000,
        discoveredBytes: 1000,
        eligibleParseBytes: 1000,
        enumeratedHarnesses: [HARNESS],
        evidence: [],
        excludedBytes: 0,
        inventoryRevision: 1,
        parseCompleteness: OnboardingInventoryCompleteness.Complete,
        physicalBytes: 1000,
        sessionsByHarness: [{ harness: HARNESS, sessionCount: SESSIONS_FOUND }],
        status: OnboardingInventoryStatus.Measured,
        uploadCompleteness: OnboardingInventoryCompleteness.Complete,
      },
    },
    state: "ready",
  };
}

function runningImport(): IngestProgress {
  return {
    byHarness: [{ harness: HARNESS, processed: 0, total: 12 }],
    complete: false,
    preparing: false,
    processed: 0,
    total: 12,
  };
}

function settledImport(): IngestProgress {
  return { ...runningImport(), complete: true, processed: 12 };
}

function installUsageStub(): void {
  (window as unknown as { desktopApi: unknown }).desktopApi = {
    agentSessionsApi: {
      usage: () => {
        const index = Math.min(usageCalls, storeReads.length - 1);
        usageCalls += 1;
        const byHarness: UsageStubCall[] = [];
        return Promise.resolve({
          byHarness: byHarness
            .concat({
              sessionCount: storeReads[index] ?? 0,
            })
            .map((row) => ({ ...row, harness: HARNESS })),
        });
      },
    },
  };
}

function collapseRepeats(
  values: readonly (number | null)[]
): (number | null)[] {
  return values.filter(
    (value, index) => index === 0 || value !== values[index - 1]
  );
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.useFakeTimers();
  usageCalls = 0;
  storeReads = STORE_READS;
  stubs.localState = readyState();
  stubs.ingest = runningImport();
  installUsageStub();
});

afterEach(() => {
  vi.useRealTimers();
  focusManager.setEventListener((handleFocus) => {
    const listener = () => handleFocus();
    window.addEventListener("visibilitychange", listener, false);
    return () => window.removeEventListener("visibilitychange", listener);
  });
  (window as unknown as { desktopApi?: unknown }).desktopApi = undefined;
});

describe("useOnboardingSessionDiscovery analyzed polling", () => {
  it("advances the analyzed count through intermediate values while the import runs", async () => {
    const { result } = renderHook(() => useOnboardingSessionDiscovery(true), {
      wrapper,
    });
    const observed: (number | null)[] = [];
    const record = () => {
      const { discovery } = result.current;
      observed.push(
        discovery.status === "measured" ? discovery.sessionsAnalyzed : null
      );
    };

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    record();
    for (let poll = 0; poll <= STORE_READS.length; poll += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BOOT_IMPORT_STORE_POLL_MS);
      });
      record();
    }

    expect(collapseRepeats(observed)).toEqual(STORE_READS);
    expect(stubs.ingest?.complete).toBe(false);
  });

  it("keeps advancing while the window is unfocused", async () => {
    focusManager.setFocused(false);
    const { result } = renderHook(() => useOnboardingSessionDiscovery(true), {
      wrapper,
    });
    const observed: (number | null)[] = [];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    for (let poll = 0; poll <= STORE_READS.length; poll += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BOOT_IMPORT_STORE_POLL_MS);
      });
      const { discovery } = result.current;
      observed.push(
        discovery.status === "measured" ? discovery.sessionsAnalyzed : null
      );
    }
    expect(collapseRepeats(observed)).toEqual(STORE_READS);
  });

  it("takes one last read on the settle edge, then stops", async () => {
    const { result, rerender } = renderHook(
      () => useOnboardingSessionDiscovery(true),
      { wrapper }
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const duringImport = usageCalls;
    stubs.ingest = settledImport();
    await act(async () => {
      rerender();
      await vi.advanceTimersByTimeAsync(0);
    });
    const afterSettle = usageCalls;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOT_IMPORT_STORE_POLL_MS * 4);
    });
    const { discovery } = result.current;
    expect(afterSettle).toBe(duringImport + 1);
    expect(usageCalls).toBe(afterSettle);
    expect(discovery.status === "measured" && discovery.sessionsAnalyzed).toBe(
      STORE_READS[1]
    );
  });

  it("keeps a genuinely empty harness reading as none rather than as motion", async () => {
    storeReads = [0, 0];
    stubs.ingest = settledImport();
    const { result } = renderHook(() => useOnboardingSessionDiscovery(true), {
      wrapper,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOT_IMPORT_STORE_POLL_MS);
    });
    const { discovery, progress } = result.current;
    expect(discovery.status).toBe("measured");
    if (discovery.status !== "measured") {
      throw new Error("expected a measured discovery");
    }
    expect(discovery.sessionsAnalyzed).toBe(0);
    expect(discovery.sources[0]?.detection).toEqual({
      analyzed: 0,
      found: SESSIONS_FOUND,
      status: "detected",
    });
    expect(progress).toEqual({ percent: 0, status: "measured" });
  });
});
