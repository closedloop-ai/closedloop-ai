import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  getMemoryPressure,
  MemoryPressureLevel,
  startHeapWatchdog,
} from "../src/main/database/db-host/db-host-memory-watchdog.js";
import {
  DbHostRequestKind,
  DbHostResponseKind,
  isDbHostResponse,
} from "../src/main/database/db-host/db-host-protocol.js";

const GIB = 1024 * 1024 * 1024;

describe("ISS-4823 db-host pressure publication (child side)", () => {
  test("the heap watchdog publishes a level derived from the SAME getMemoryPressure signal", () => {
    const heapOnlyQuiet = getMemoryPressure(
      { heapUsed: 1, rss: 20 * GIB },
      { warnHeapBytes: 8 * GIB, rssHighWaterBytes: 10 * GIB }
    );
    assert.equal(heapOnlyQuiet.level, MemoryPressureLevel.High);

    const quiet = getMemoryPressure(
      { heapUsed: 1, rss: 1 },
      { warnHeapBytes: 8 * GIB, rssHighWaterBytes: 10 * GIB }
    );
    assert.equal(quiet.level, MemoryPressureLevel.Ok);
  });

  test("the real publisher across quiet, repeated high, the falling edge, and after stop()", () => {
    const timers = createFakeIntervals();
    const levels: MemoryPressureLevel[] = [];
    let sample = { heapUsed: 1, rss: 1 };
    const watchdog = startHeapWatchdog({
      log: () => undefined,
      warnHeapBytes: 8 * GIB,
      sampleIntervalMs: 1000,
      readMemoryUsage: () => sample,
      setIntervalFn: timers.setIntervalFn,
      clearIntervalFn: timers.clearIntervalFn,
      onPressureChange: (level) => levels.push(level),
    });

    timers.tick();
    timers.tick();
    assert.deepEqual(levels, []);

    sample = { heapUsed: 1, rss: 20 * GIB };
    timers.tick();
    timers.tick();
    timers.tick();
    assert.deepEqual(levels, [
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
    ]);

    sample = { heapUsed: 1, rss: 1 };
    timers.tick();
    timers.tick();
    assert.deepEqual(levels, [
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
      MemoryPressureLevel.Ok,
    ]);

    watchdog.stop();
    assert.equal(timers.cleared, 1);
    sample = { heapUsed: 1, rss: 20 * GIB };
    timers.tick();
    assert.deepEqual(levels, [
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
      MemoryPressureLevel.High,
      MemoryPressureLevel.Ok,
    ]);
  });

  test("the pressure message is a recognized db-host response", () => {
    assert.equal(
      isDbHostResponse({
        kind: DbHostResponseKind.MemoryPressure,
        level: MemoryPressureLevel.High,
      }),
      true
    );
  });

  test("a pressure message with a missing or unknown level is REJECTED", () => {
    for (const malformed of [
      { kind: DbHostResponseKind.MemoryPressure },
      { kind: DbHostResponseKind.MemoryPressure, level: null },
      { kind: DbHostResponseKind.MemoryPressure, level: "" },
      { kind: DbHostResponseKind.MemoryPressure, level: "critical" },
      { kind: DbHostResponseKind.MemoryPressure, level: 1 },
    ]) {
      assert.equal(isDbHostResponse(malformed), false);
    }
  });
});

describe("ISS-4823 pressure caching + staleness (main side)", () => {
  const openClient = async (): Promise<{
    client: DbHostClient;
    publish: (level: MemoryPressureLevel) => void;
    exit: () => void;
    setNow: (ms: number) => void;
  }> => {
    let clock = 0;
    let exitListener: ((code: number | null) => void) | undefined;
    let messageListener: ((message: unknown) => void) | undefined;
    const posted: { kind: string; id?: number }[] = [];
    const child = {
      stderr: null,
      on(event: string, listener: (...args: unknown[]) => void) {
        if (event === "exit") {
          exitListener = listener as (code: number | null) => void;
        }
        if (event === "message") {
          messageListener = listener as (message: unknown) => void;
        }
        return child;
      },
      postMessage(message: { kind: string; id?: number }) {
        posted.push(message);
        if (message.kind === DbHostRequestKind.Init) {
          queueMicrotask(() =>
            messageListener?.({
              kind: DbHostResponseKind.Ready,
              id: message.id,
            })
          );
        }
      },
      kill() {},
    };
    const client = new DbHostClient({
      onEmit: () => undefined,
      onLog: () => undefined,
      now: () => clock,
      fork: () => child as unknown as never,
    });
    await client.start({ dataDir: "/tmp/iss-4823" });
    return {
      client,
      publish: (level) =>
        messageListener?.({
          kind: DbHostResponseKind.MemoryPressure,
          level,
        }),
      exit: () => exitListener?.(0),
      setNow: (ms) => {
        clock = ms;
      },
    };
  };

  test("a freshly published high reads as under pressure", async () => {
    const { client, publish, setNow } = await openClient();
    assert.equal(client.isUnderMemoryPressure(), false);

    setNow(1000);
    publish(MemoryPressureLevel.High);
    setNow(2000);
    assert.equal(client.isUnderMemoryPressure(), true);
  });

  test("a STALE high reads as NOT under pressure", async () => {
    const { client, publish, setNow } = await openClient();
    setNow(1000);
    publish(MemoryPressureLevel.High);

    setNow(1000 + 5999);
    assert.equal(client.isUnderMemoryPressure(), true);
    setNow(1000 + 6000);
    assert.equal(client.isUnderMemoryPressure(), false);
  });

  test("a published ok clears a prior high", async () => {
    const { client, publish, setNow } = await openClient();
    setNow(1000);
    publish(MemoryPressureLevel.High);
    assert.equal(client.isUnderMemoryPressure(), true);

    publish(MemoryPressureLevel.Ok);
    assert.equal(client.isUnderMemoryPressure(), false);
  });

  test("a BACKWARD clock step reads as stale, not as indefinitely fresh", async () => {
    const { client, publish, setNow } = await openClient();
    setNow(10_000);
    publish(MemoryPressureLevel.High);
    assert.equal(client.isUnderMemoryPressure(), true);

    setNow(9000);
    assert.equal(client.isUnderMemoryPressure(), false);
  });

  test("a child EXIT drops the cached high immediately", async () => {
    const { client, publish, exit, setNow } = await openClient();
    setNow(1000);
    publish(MemoryPressureLevel.High);
    assert.equal(client.isUnderMemoryPressure(), true);

    exit();
    assert.equal(client.isUnderMemoryPressure(), false);
  });
});

function createFakeIntervals(): {
  setIntervalFn: typeof setInterval;
  clearIntervalFn: typeof clearInterval;
  tick: () => void;
  cleared: number;
} {
  let callback: (() => void) | null = null;
  const handle = { unref: () => handle } as unknown as NodeJS.Timeout;
  const harness = {
    setIntervalFn: ((fn: () => void) => {
      callback = fn;
      return handle;
    }) as unknown as typeof setInterval,
    clearIntervalFn: (() => {
      callback = null;
      harness.cleared += 1;
    }) as unknown as typeof clearInterval,
    tick: () => callback?.(),
    cleared: 0,
  };
  return harness;
}
