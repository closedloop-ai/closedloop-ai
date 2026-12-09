import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createHealthProbe,
  DOC_SYNC_DEPENDENCY_LOST_EVENT,
  DOC_SYNC_DEPENDENCY_RESTORED_EVENT,
  DocSyncDependency,
  startHealthProbe,
} from "../http/health-probe";

const TIMEOUT_MS = 2000;
const INTERVAL_MS = 15_000;

let error: ReturnType<typeof spyError>;
let info: ReturnType<typeof spyInfo>;

function spyError() {
  return vi.spyOn(log, "error").mockImplementation(() => undefined);
}

function spyInfo() {
  return vi.spyOn(log, "info").mockImplementation(() => undefined);
}

beforeEach(() => {
  vi.useFakeTimers();
  error = spyError();
  info = spyInfo();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function probe(ping: () => Promise<void>) {
  return createHealthProbe({ ping, timeoutMs: TIMEOUT_MS });
}

function refused(): Promise<void> {
  return Promise.reject(
    Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })
  );
}

function lostLogs() {
  return error.mock.calls.filter(
    ([, fields]) =>
      JSON.stringify(fields).includes(DOC_SYNC_DEPENDENCY_LOST_EVENT) === true
  );
}

function restoredLogs() {
  return info.mock.calls.filter(
    ([, fields]) =>
      JSON.stringify(fields).includes(DOC_SYNC_DEPENDENCY_RESTORED_EVENT) ===
      true
  );
}

describe("createHealthProbe", () => {
  it("reports ok when the ping resolves, logging a restore on the first success only", async () => {
    const health = probe(() => Promise.resolve());

    await expect(health.check()).resolves.toEqual({ ok: true });
    await health.check();

    expect(error).not.toHaveBeenCalled();
    expect(restoredLogs()).toEqual([
      [
        "Doc sync dependency restored",
        {
          event: DOC_SYNC_DEPENDENCY_RESTORED_EVENT,
          dependency: DocSyncDependency.Database,
        },
      ],
    ]);
  });

  it("clears a loss logged by a task replaced mid-outage on its replacement's first healthy check", async () => {
    await probe(refused).check();
    expect(lostLogs()).toHaveLength(1);
    expect(restoredLogs()).toHaveLength(0);

    await expect(probe(() => Promise.resolve()).check()).resolves.toEqual({
      ok: true,
    });

    expect(restoredLogs()).toHaveLength(1);
    expect(lostLogs()).toHaveLength(1);
  });

  it("reports not ok when the ping rejects, logging the loss once with its code", async () => {
    await expect(probe(refused).check()).resolves.toEqual({ ok: false });

    expect(error).toHaveBeenCalledWith("Doc sync dependency lost", {
      event: DOC_SYNC_DEPENDENCY_LOST_EVENT,
      dependency: DocSyncDependency.Database,
      code: "ECONNREFUSED",
    });
  });

  it("reports not ok at the timeout when the ping never settles, with code timeout", async () => {
    let verdict: { ok: boolean } | undefined;
    probe(() => new Promise<void>(() => undefined))
      .check()
      .then((settled) => {
        verdict = settled;
      });

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1);
    expect(verdict).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(verdict).toEqual({ ok: false });
    expect(error).toHaveBeenCalledWith(
      "Doc sync dependency lost",
      expect.objectContaining({ code: "timeout" })
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never starts a second ping while a timed-out one is still pending", async () => {
    let settle: (() => void) | undefined;
    const ping = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        })
    );
    const health = probe(ping);

    const first = health.check();
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    await expect(first).resolves.toEqual({ ok: false });
    const second = health.check();
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    await expect(second).resolves.toEqual({ ok: false });
    expect(ping).toHaveBeenCalledTimes(1);

    settle?.();
    await vi.advanceTimersByTimeAsync(0);
    const third = health.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(ping).toHaveBeenCalledTimes(2);
    settle?.();
    await expect(third).resolves.toEqual({ ok: true });
  });

  it("shares one ping between concurrent checks", async () => {
    const ping = vi.fn(() => Promise.resolve());
    const health = probe(ping);

    const verdicts = await Promise.all([health.check(), health.check()]);

    expect(verdicts).toEqual([{ ok: true }, { ok: true }]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it("logs a loss once across repeated failures, and a restore once on recovery", async () => {
    let up = false;
    const health = probe(() => (up ? Promise.resolve() : refused()));

    await health.check();
    await health.check();
    expect(lostLogs()).toHaveLength(1);
    expect(restoredLogs()).toHaveLength(0);

    up = true;
    await expect(health.check()).resolves.toEqual({ ok: true });
    await health.check();

    expect(restoredLogs()).toEqual([
      [
        "Doc sync dependency restored",
        {
          event: DOC_SYNC_DEPENDENCY_RESTORED_EVENT,
          dependency: DocSyncDependency.Database,
        },
      ],
    ]);
    expect(lostLogs()).toHaveLength(1);
  });
});

describe("startHealthProbe", () => {
  it("checks at once and then every interval, logging the loss and then the restore", async () => {
    let up = false;
    const stop = startHealthProbe({
      ping: () => (up ? Promise.resolve() : refused()),
      intervalMs: INTERVAL_MS,
      timeoutMs: TIMEOUT_MS,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(lostLogs()).toHaveLength(1);
    expect(restoredLogs()).toHaveLength(0);

    up = true;
    await vi.advanceTimersByTimeAsync(INTERVAL_MS - 1);
    expect(restoredLogs()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(restoredLogs()).toHaveLength(1);
    expect(lostLogs()).toHaveLength(1);

    stop();
  });

  it("checks no more, and leaves no timer, once stopped", async () => {
    const ping = vi.fn(() => Promise.resolve());
    const stop = startHealthProbe({
      ping,
      intervalMs: INTERVAL_MS,
      timeoutMs: TIMEOUT_MS,
    });
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(ping).toHaveBeenCalledTimes(2);

    stop();
    await vi.advanceTimersByTimeAsync(INTERVAL_MS * 3);

    expect(ping).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
