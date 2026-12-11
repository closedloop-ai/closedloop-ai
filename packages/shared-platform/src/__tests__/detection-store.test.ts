import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canRearmGatewayDetection,
  ensureGatewayDetection,
  getAbsentSweepCount,
  getGatewayDetectionSnapshot,
  getNextProbeDelayMs,
  getRearmIntervalMs,
  isGatewayDetectionExhausted,
  rearmGatewayDetection,
  resetGatewayDetectionForTests,
  startGatewayDetectionPolling,
  subscribeGatewayDetection,
} from "../detection-store";
import type { GatewayDetectionState } from "../types";

vi.mock("../gateway-probe", () => ({
  probeGateway: vi.fn(),
}));

import { probeGateway } from "../gateway-probe";

const mockProbeGateway = vi.mocked(probeGateway);

const CACHE_TTL_MS = 60_000;
const DETECTED_POLL_INTERVAL_MS = 10_000;
const DEFAULT_MAX_ABSENT_SWEEPS = 1;
const FAST_POLL_MAX_ABSENT_SWEEPS = 12;
const RECOVERY_MAX_ABSENT_SWEEPS = 3;
const REARM_BASE_INTERVAL_MS = 30_000;
const REARM_MAX_INTERVAL_MS = 30 * 60_000;

const DETECTED_PROBE = {
  detected: true,
  port: 19_432,
  version: "1.0.0",
  machineName: "test",
  gatewayId: "gw-1",
  capabilities: {},
  onboardingCompleted: true,
} as const;

const ABSENT_PROBE = {
  detected: false,
  port: null,
  version: null,
  machineName: null,
  gatewayId: null,
  capabilities: null,
  onboardingCompleted: null,
} as const;

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function probeCount(): number {
  return mockProbeGateway.mock.calls.length;
}

function createFakeEventTarget() {
  const handlers = new Map<string, Set<() => void>>();
  const target = {
    visibilityState: "visible",
    addEventListener(type: string, listener: () => void): void {
      const existing = handlers.get(type) ?? new Set<() => void>();
      existing.add(listener);
      handlers.set(type, existing);
    },
    removeEventListener(type: string, listener: () => void): void {
      handlers.get(type)?.delete(listener);
    },
  };

  return {
    target,
    setVisibility(state: string): void {
      target.visibilityState = state;
    },
    dispatch(type: string): void {
      for (const listener of [...(handlers.get(type) ?? [])]) {
        listener();
      }
    },
    listenerCount(): number {
      let total = 0;
      for (const set of handlers.values()) {
        total += set.size;
      }
      return total;
    },
  };
}

function stateWith(
  overrides: Partial<GatewayDetectionState>
): GatewayDetectionState {
  return {
    detected: false,
    loading: false,
    port: null,
    version: null,
    machineName: null,
    gatewayId: null,
    capabilities: null,
    onboardingCompleted: null,
    checkedAt: 1,
    ...overrides,
  };
}

describe("detection-store", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    resetGatewayDetectionForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns default state initially", () => {
    const snapshot = getGatewayDetectionSnapshot();
    expect(snapshot.detected).toBe(false);
    expect(snapshot.loading).toBe(true);
    expect(snapshot.checkedAt).toBeNull();
  });

  it("updates snapshot after successful probe", async () => {
    mockProbeGateway.mockResolvedValueOnce({
      detected: true,
      port: 19_432,
      version: "1.0.0",
      machineName: "test-machine",
      gatewayId: "gw-123",
      capabilities: {},
      onboardingCompleted: true,
    });

    const result = await ensureGatewayDetection();

    expect(result.detected).toBe(true);
    expect(result.port).toBe(19_432);
    expect(result.version).toBe("1.0.0");
    expect(result.loading).toBe(false);
    expect(result.checkedAt).toBeTypeOf("number");
  });

  it("handles probe failure gracefully", async () => {
    mockProbeGateway.mockRejectedValueOnce(new Error("Network error"));

    const result = await ensureGatewayDetection();

    expect(result.detected).toBe(false);
    expect(result.loading).toBe(false);
    expect(result.checkedAt).toBeTypeOf("number");
  });

  it("uses cached result within TTL", async () => {
    mockProbeGateway.mockResolvedValueOnce(DETECTED_PROBE);

    await ensureGatewayDetection();
    const firstCallCount = probeCount();

    await ensureGatewayDetection();
    expect(probeCount()).toBe(firstCallCount);
  });

  it("notifies listeners on state change", async () => {
    const listener = vi.fn();
    subscribeGatewayDetection(listener);

    mockProbeGateway.mockResolvedValueOnce(DETECTED_PROBE);

    await ensureGatewayDetection();
    expect(listener).toHaveBeenCalled();
  });

  it("returns SSR-safe state when window is undefined", async () => {
    vi.stubGlobal("window", undefined);
    resetGatewayDetectionForTests();

    const result = await ensureGatewayDetection();
    expect(result.detected).toBe(false);
    expect(result.loading).toBe(false);
  });

  it("deduplicates concurrent probes", async () => {
    const callCountBefore = probeCount();
    let resolveProbe:
      | ((value: Awaited<ReturnType<typeof probeGateway>>) => void)
      | undefined;
    mockProbeGateway.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        })
    );

    const p1 = ensureGatewayDetection({ force: true });
    const p2 = ensureGatewayDetection({ force: true });

    resolveProbe?.(DETECTED_PROBE);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(probeCount() - callCountBefore).toBe(1);
  });

  it("resolves an absent state (no throw) when the loopback probe is rejected", async () => {
    mockProbeGateway.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(ensureGatewayDetection()).resolves.toMatchObject({
      detected: false,
      loading: false,
    });
  });

  it("counts a rejected loopback probe as an absent sweep", async () => {
    mockProbeGateway.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await ensureGatewayDetection();

    expect(getAbsentSweepCount()).toBe(1);
  });
});

describe("getNextProbeDelayMs", () => {
  it("treats a missing options argument as zero sweeps and keeps polling", () => {
    expect(getNextProbeDelayMs(stateWith({ detected: false }))).toBe(
      DETECTED_POLL_INTERVAL_MS
    );
  });

  it("uses the responsive cadence while the gateway is present", () => {
    expect(getNextProbeDelayMs(stateWith({ detected: true }))).toBe(
      DETECTED_POLL_INTERVAL_MS
    );
  });

  it("stops default-loop probing entirely once a sweep comes back absent", () => {
    const absent = stateWith({ detected: false });
    expect(getNextProbeDelayMs(absent, { absentSweeps: 0 })).toBe(
      DETECTED_POLL_INTERVAL_MS
    );
    expect(
      getNextProbeDelayMs(absent, { absentSweeps: DEFAULT_MAX_ABSENT_SWEEPS })
    ).toBeNull();
    expect(getNextProbeDelayMs(absent, { absentSweeps: 500 })).toBeNull();
  });

  it("gives fastPoll a larger absent budget, then stops too", () => {
    const absent = stateWith({ detected: false });
    expect(
      getNextProbeDelayMs(absent, {
        fastPoll: true,
        absentSweeps: FAST_POLL_MAX_ABSENT_SWEEPS - 1,
      })
    ).toBe(DETECTED_POLL_INTERVAL_MS);
    expect(
      getNextProbeDelayMs(absent, {
        fastPoll: true,
        absentSweeps: FAST_POLL_MAX_ABSENT_SWEEPS,
      })
    ).toBeNull();
    expect(
      getNextProbeDelayMs(absent, { fastPoll: true, absentSweeps: 500 })
    ).toBeNull();
  });

  it("returns to the responsive cadence once the gateway appears", () => {
    expect(
      getNextProbeDelayMs(stateWith({ detected: true }), {
        fastPoll: true,
        absentSweeps: 999,
      })
    ).toBe(DETECTED_POLL_INTERVAL_MS);
  });
});

describe("startGatewayDetectionPolling", () => {
  let fakeWindow: ReturnType<typeof createFakeEventTarget>;
  let fakeDocument: ReturnType<typeof createFakeEventTarget>;

  beforeEach(() => {
    fakeWindow = createFakeEventTarget();
    fakeDocument = createFakeEventTarget();
    vi.stubGlobal("window", fakeWindow.target);
    vi.stubGlobal("document", fakeDocument.target);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T00:00:00.000Z"));
    mockProbeGateway.mockReset();
    resetGatewayDetectionForTests();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stops probing entirely after a single absent sweep", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(probeCount()).toBe(1);

    dispose();
  });

  it("does not re-probe when a route change remounts the hook after the stop", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    dispose();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(CACHE_TTL_MS * 5);

    const disposeAgain = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);

    disposeAgain();
  });

  it("does not re-probe on cache expiry once the gateway is known absent", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    await ensureGatewayDetection();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(CACHE_TTL_MS * 3);
    await ensureGatewayDetection();

    expect(probeCount()).toBe(1);
  });

  it("bounds the fastPoll probe loop and then stops", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling({ fastPoll: true });
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS * 500);
    expect(probeCount()).toBe(FAST_POLL_MAX_ABSENT_SWEEPS);
    expect(vi.getTimerCount()).toBe(0);

    dispose();
  });

  it("keeps the responsive cadence while the gateway is present", async () => {
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);
    expect(probeCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);
    expect(probeCount()).toBe(3);

    dispose();
  });

  it("re-arms on a focus signal when the desktop app starts later", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    fakeWindow.dispatch("focus");
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(REARM_BASE_INTERVAL_MS);
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);
    fakeWindow.dispatch("focus");
    await flushMicrotasks();

    expect(probeCount()).toBe(2);
    expect(getGatewayDetectionSnapshot().detected).toBe(true);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);
    expect(probeCount()).toBe(3);

    dispose();
  });

  it("re-arms on a visibility signal as well as focus", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(REARM_BASE_INTERVAL_MS);
    fakeDocument.dispatch("visibilitychange");
    await flushMicrotasks();

    expect(probeCount()).toBe(2);
    expect(fakeWindow.listenerCount()).toBe(1);

    dispose();
  });

  it("backs the re-arm debounce off while re-arms keep finding nothing", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS);

    await vi.advanceTimersByTimeAsync(REARM_BASE_INTERVAL_MS);
    fakeWindow.dispatch("focus");
    await flushMicrotasks();
    expect(probeCount()).toBe(2);
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS * 2);

    await vi.advanceTimersByTimeAsync(REARM_BASE_INTERVAL_MS);
    fakeWindow.dispatch("focus");
    await flushMicrotasks();
    expect(probeCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(REARM_BASE_INTERVAL_MS);
    fakeWindow.dispatch("focus");
    await flushMicrotasks();
    expect(probeCount()).toBe(3);

    dispose();
  });

  it("caps the re-arm debounce so it cannot grow without bound", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();

    for (let attempt = 0; attempt < 20; attempt++) {
      await vi.advanceTimersByTimeAsync(REARM_MAX_INTERVAL_MS);
      fakeWindow.dispatch("focus");
      await flushMicrotasks();
    }

    expect(getRearmIntervalMs()).toBe(REARM_MAX_INTERVAL_MS);
    expect(canRearmGatewayDetection()).toBe(false);

    dispose();
  });

  it("resumes a stopped loop from an explicit re-arm", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);
    await rearmGatewayDetection();
    await flushMicrotasks();

    expect(probeCount()).toBe(2);
    expect(getGatewayDetectionSnapshot().detected).toBe(true);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);
    expect(probeCount()).toBe(3);

    dispose();
  });

  it("probes once for an explicit re-arm with no poll loop mounted", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    await ensureGatewayDetection();
    expect(probeCount()).toBe(1);

    await rearmGatewayDetection();
    expect(probeCount()).toBe(2);
  });

  it("clears the pending timer and re-arm listeners on dispose", async () => {
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);
    expect(fakeWindow.listenerCount()).toBe(1);
    expect(fakeDocument.listenerCount()).toBe(1);

    dispose();

    expect(vi.getTimerCount()).toBe(0);
    expect(fakeWindow.listenerCount()).toBe(0);
    expect(fakeDocument.listenerCount()).toBe(0);

    fakeWindow.dispatch("focus");
    fakeDocument.dispatch("visibilitychange");
    await vi.advanceTimersByTimeAsync(REARM_MAX_INTERVAL_MS * 2);
    await flushMicrotasks();
    expect(probeCount()).toBe(1);
  });

  it("arms no timer when disposed before the initial probe resolves", async () => {
    let resolveProbe:
      | ((value: Awaited<ReturnType<typeof probeGateway>>) => void)
      | undefined;
    mockProbeGateway.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProbe = resolve;
        })
    );

    const dispose = startGatewayDetectionPolling();
    dispose();

    resolveProbe?.(DETECTED_PROBE);
    await flushMicrotasks();

    expect(vi.getTimerCount()).toBe(0);
    expect(fakeWindow.listenerCount()).toBe(0);
    expect(fakeDocument.listenerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS * 5);
    expect(probeCount()).toBe(1);

    dispose();
  });

  it("spends one shared absent budget across concurrent mount sites", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const disposers = [
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
    ];
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    expect(probeCount()).toBe(1);

    for (const dispose of disposers) {
      dispose();
    }
  });

  it("recovers a detected gateway that goes quiet for a sweep", async () => {
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(getGatewayDetectionSnapshot().detected).toBe(true);

    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);
    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);
    expect(getGatewayDetectionSnapshot().detected).toBe(false);

    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);
    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS);

    expect(getGatewayDetectionSnapshot().detected).toBe(true);

    dispose();
  });

  it("stops after the recovery budget when the gateway really did shut down", async () => {
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    const detectedProbes = probeCount();

    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    expect(probeCount() - detectedProbes).toBe(RECOVERY_MAX_ABSENT_SWEEPS);
    expect(vi.getTimerCount()).toBe(0);

    dispose();
  });

  it("re-checks the shared budget when a staggered timer fires", async () => {
    mockProbeGateway.mockResolvedValue(DETECTED_PROBE);

    const disposeFirst = startGatewayDetectionPolling();
    await flushMicrotasks();
    const detectedProbes = probeCount();

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS / 2);
    const disposeSecond = startGatewayDetectionPolling();
    await flushMicrotasks();

    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    expect(probeCount() - detectedProbes).toBe(RECOVERY_MAX_ABSENT_SWEEPS);
    expect(vi.getTimerCount()).toBe(0);

    disposeFirst();
    disposeSecond();
  });

  it("does not charge the passive backoff for an explicit user re-check", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS);

    await rearmGatewayDetection({ userInitiated: true });
    await rearmGatewayDetection({ userInitiated: true });
    await flushMicrotasks();

    expect(probeCount()).toBe(3);
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS);

    dispose();
  });

  it("counts one re-arm attempt when several consumers share one signal", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const disposers = [
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
      startGatewayDetectionPolling(),
    ];
    await flushMicrotasks();
    expect(probeCount()).toBe(1);
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS);

    await vi.advanceTimersByTimeAsync(60 * 60_000);
    fakeDocument.dispatch("visibilitychange");
    fakeWindow.dispatch("focus");
    await flushMicrotasks();

    expect(probeCount()).toBe(2);
    expect(getRearmIntervalMs()).toBe(REARM_BASE_INTERVAL_MS * 2);

    for (const dispose of disposers) {
      dispose();
    }
  });

  it("ignores a visibility signal raised as the tab is being hidden", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    fakeDocument.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    fakeDocument.dispatch("visibilitychange");
    await flushMicrotasks();
    expect(probeCount()).toBe(1);

    fakeDocument.setVisibility("visible");
    fakeDocument.dispatch("visibilitychange");
    await flushMicrotasks();
    expect(probeCount()).toBe(2);

    dispose();
  });

  it("restores the fastPoll budget when the onboarding step remounts", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling({ fastPoll: true });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS * 500);
    expect(probeCount()).toBe(FAST_POLL_MAX_ABSENT_SWEEPS);
    dispose();

    const disposeAgain = startGatewayDetectionPolling({ fastPoll: true });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS * 500);

    expect(probeCount()).toBe(FAST_POLL_MAX_ABSENT_SWEEPS * 2);
    disposeAgain();
  });
});

describe("isGatewayDetectionExhausted", () => {
  let fakeWindow: ReturnType<typeof createFakeEventTarget>;
  let fakeDocument: ReturnType<typeof createFakeEventTarget>;

  beforeEach(() => {
    fakeWindow = createFakeEventTarget();
    fakeDocument = createFakeEventTarget();
    vi.stubGlobal("window", fakeWindow.target);
    vi.stubGlobal("document", fakeDocument.target);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-05T00:00:00.000Z"));
    mockProbeGateway.mockReset();
    resetGatewayDetectionForTests();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports a default loop exhausted after its single sweep", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling();
    await flushMicrotasks();

    expect(getAbsentSweepCount()).toBe(DEFAULT_MAX_ABSENT_SWEEPS);
    expect(vi.getTimerCount()).toBe(0);
    expect(isGatewayDetectionExhausted()).toBe(true);

    dispose();
  });

  it("is not exhausted while a fastPoll loop still has sweeps queued", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling({ fastPoll: true });
    await flushMicrotasks();

    expect(getAbsentSweepCount()).toBe(DEFAULT_MAX_ABSENT_SWEEPS);
    expect(isGatewayDetectionExhausted()).toBe(false);

    await vi.advanceTimersByTimeAsync(DETECTED_POLL_INTERVAL_MS * 500);
    expect(probeCount()).toBe(FAST_POLL_MAX_ABSENT_SWEEPS);
    expect(isGatewayDetectionExhausted()).toBe(true);

    dispose();
  });

  it("returns to the default budget once the fastPoll loop is disposed", async () => {
    mockProbeGateway.mockResolvedValue(ABSENT_PROBE);

    const dispose = startGatewayDetectionPolling({ fastPoll: true });
    await flushMicrotasks();
    expect(isGatewayDetectionExhausted()).toBe(false);

    dispose();
    dispose();

    expect(isGatewayDetectionExhausted()).toBe(true);
  });
});
