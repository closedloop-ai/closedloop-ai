import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WindowRevealReason } from "../src/main/lifecycle/initial-window-reveal-gate.js";
import { RendererReadinessGates } from "../src/main/lifecycle/renderer-readiness-gates.js";

type LogCall = [scope: string, message: string];

function makeGates() {
  const info = vi.fn<(scope: string, message: string) => void>();
  const warn = vi.fn<(scope: string, message: string) => void>();
  return { gates: new RendererReadinessGates({ info, warn }), info, warn };
}

function track(promise: Promise<unknown>): { settled: () => boolean } {
  let done = false;
  promise.then(
    () => {
      done = true;
    },
    () => undefined
  );
  return { settled: () => done };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-15T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("dashboard data gate", () => {
  it("resolves at once and logs once when data was already served", async () => {
    const { gates, info } = makeGates();
    gates.notifyInitialDashboardDataServed();
    gates.notifyInitialDashboardDataServed();
    expect(info.mock.calls).toEqual<LogCall[]>([
      ["startup", "Initial dashboard DB data served"],
    ]);
    const waiter = track(gates.whenInitialDashboardDataServed());
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
  });

  it("does not warn when the data arrives before the 10s fail-open", async () => {
    const { gates, warn } = makeGates();
    const waiter = track(gates.waitForInitialDashboardDataServedOrTimeout("x"));
    await vi.advanceTimersByTimeAsync(9999);
    expect(waiter.settled()).toBe(false);
    gates.notifyInitialDashboardDataServed();
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns with the context after 10s when no data arrives", async () => {
    const { gates, warn } = makeGates();
    const waiter = track(
      gates.waitForInitialDashboardDataServedOrTimeout("ctx")
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(waiter.settled()).toBe(true);
    expect(warn.mock.calls).toEqual<LogCall[]>([
      [
        "startup",
        "ctx continuing after 10000ms initial dashboard data timeout",
      ],
    ]);
  });

  it("skips the race entirely when already served", async () => {
    const { gates, warn } = makeGates();
    gates.notifyInitialDashboardDataServed();
    const waiter = track(gates.waitForInitialDashboardDataServedOrTimeout("x"));
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("live DB idle gate", () => {
  it("is idempotent and resolves pending waiters once", async () => {
    const { gates, info } = makeGates();
    const pending = track(gates.whenInitialRendererLiveDbIdle());
    gates.notifyInitialRendererLiveDbIdle();
    gates.notifyInitialRendererLiveDbIdle();
    await vi.advanceTimersByTimeAsync(0);
    expect(pending.settled()).toBe(true);
    expect(info.mock.calls).toEqual<LogCall[]>([
      ["startup", "Renderer live DB idle reached"],
    ]);
    const after = track(gates.whenInitialRendererLiveDbIdle());
    await vi.advanceTimersByTimeAsync(0);
    expect(after.settled()).toBe(true);
  });

  it("stamps the quiet window, so a recent read is reported", () => {
    const { gates } = makeGates();
    gates.notifyInitialRendererLiveDbIdle();
    expect(gates.hasRecentRendererRead()).toBe(true);
    vi.advanceTimersByTime(751);
    expect(gates.hasRecentRendererRead()).toBe(false);
  });

  it("warns after 2s when idle never arrives, and not when it does", async () => {
    const { gates, warn } = makeGates();
    const late = track(gates.waitForInitialRendererLiveDbIdleOrTimeout("boot"));
    await vi.advanceTimersByTimeAsync(2000);
    expect(late.settled()).toBe(true);
    expect(warn.mock.calls).toEqual<LogCall[]>([
      ["startup", "boot continuing after 2000ms renderer live DB idle timeout"],
    ]);
    warn.mockClear();
    gates.notifyInitialRendererLiveDbIdle();
    const ready = track(
      gates.waitForInitialRendererLiveDbIdleOrTimeout("boot")
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(ready.settled()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("cloud socket readiness", () => {
  it("waits for BOTH signals; one alone still fails open with a warning", async () => {
    const { gates, warn } = makeGates();
    gates.notifyInitialDashboardDataServed();
    const waiter = track(gates.waitForDashboardReadinessBeforeCloudSocket());
    await vi.advanceTimersByTimeAsync(1999);
    expect(waiter.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(waiter.settled()).toBe(true);
    expect(warn.mock.calls).toEqual<LogCall[]>([
      [
        "cloud-socket",
        "Starting cloud socket after 2000ms dashboard readiness timeout",
      ],
    ]);
  });

  it("resolves without a timer when both signals are in", async () => {
    const { gates, warn } = makeGates();
    gates.notifyInitialDashboardDataServed();
    gates.notifyInitialRendererLiveDbIdle();
    const waiter = track(gates.waitForDashboardReadinessBeforeCloudSocket());
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("background slot", () => {
  it("returns after one yield when no input is recent", async () => {
    const { gates } = makeGates();
    const waiter = track(gates.waitForRendererBackgroundSlot());
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
  });

  it("holds for the rest of the 750ms quiet window after input", async () => {
    const { gates } = makeGates();
    gates.notifyRendererUserInput();
    vi.advanceTimersByTime(250);
    const waiter = track(gates.waitForRendererBackgroundSlot());
    await vi.advanceTimersByTimeAsync(499);
    expect(waiter.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(waiter.settled()).toBe(true);
  });

  it("gives up after 2s of continuous input", async () => {
    const { gates } = makeGates();
    const waiter = track(gates.waitForRendererBackgroundSlot());
    gates.notifyRendererUserInput();
    for (let elapsed = 0; elapsed < 1900; elapsed += 100) {
      await vi.advanceTimersByTimeAsync(100);
      gates.notifyRendererUserInput();
      expect(waiter.settled()).toBe(false);
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(waiter.settled()).toBe(true);
  });
});

describe("collector import flag", () => {
  it("flips from false to true", () => {
    const { gates } = makeGates();
    expect(gates.isInitialCollectorImportComplete()).toBe(false);
    gates.notifyInitialCollectorImportComplete();
    expect(gates.isInitialCollectorImportComplete()).toBe(true);
  });
});

describe("renderer mount and window reveal", () => {
  it("returns AppMounted at once when already mounted, and logs mount once", async () => {
    const { gates, info } = makeGates();
    gates.notifyRendererMounted();
    gates.notifyRendererMounted();
    expect(info.mock.calls).toEqual<LogCall[]>([
      ["startup", "Renderer app mounted"],
    ]);
    await expect(gates.waitForInitialWindowRevealReadiness()).resolves.toBe(
      WindowRevealReason.AppMounted
    );
    const mounted = track(gates.whenInitialRendererMounted());
    await vi.advanceTimersByTimeAsync(0);
    expect(mounted.settled()).toBe(true);
  });

  it("returns AppMounted when the mount lands inside the window", async () => {
    const { gates, warn } = makeGates();
    const result = gates.waitForInitialWindowRevealReadiness();
    await vi.advanceTimersByTimeAsync(1000);
    gates.notifyRendererMounted();
    await expect(result).resolves.toBe(WindowRevealReason.AppMounted);
    expect(warn).not.toHaveBeenCalled();
  });

  it("fails open with MountFailOpen after 2s", async () => {
    const { gates, warn } = makeGates();
    const result = gates.waitForInitialWindowRevealReadiness();
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toBe(WindowRevealReason.MountFailOpen);
    expect(warn.mock.calls).toEqual<LogCall[]>([
      [
        "startup",
        "Revealing desktop window after 2000ms renderer mount timeout",
      ],
    ]);
  });

  it("reset re-arms the mount gate", async () => {
    const { gates } = makeGates();
    const first = track(gates.whenInitialRendererMounted());
    gates.notifyRendererMounted();
    gates.resetRendererMounted();
    const rearmed = track(gates.whenInitialRendererMounted());
    await vi.advanceTimersByTimeAsync(0);
    expect(first.settled()).toBe(true);
    expect(rearmed.settled()).toBe(false);
    gates.notifyRendererMounted();
    await vi.advanceTimersByTimeAsync(0);
    expect(rearmed.settled()).toBe(true);
  });

  it("reset drops waiters registered before it", async () => {
    const { gates } = makeGates();
    const orphan = track(gates.whenInitialRendererMounted());
    gates.resetRendererMounted();
    const fresh = track(gates.whenInitialRendererMounted());
    gates.notifyRendererMounted();
    await vi.advanceTimersByTimeAsync(0);
    expect(fresh.settled()).toBe(true);
    expect(orphan.settled()).toBe(false);
  });
});

describe("fail-open race tie", () => {
  it("does not warn when the signal lands in the same tick the timer fires", async () => {
    const { gates, warn } = makeGates();
    const waiter = track(
      gates.waitForInitialDashboardDataServedOrTimeout("tie")
    );
    await vi.advanceTimersByTimeAsync(9999);
    vi.advanceTimersByTime(1);
    gates.notifyInitialDashboardDataServed();
    await vi.advanceTimersByTimeAsync(0);
    expect(waiter.settled()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });
});
