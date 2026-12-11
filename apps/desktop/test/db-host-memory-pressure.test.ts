import assert from "node:assert/strict";
import { test } from "vitest";
import { getMemoryPressure } from "../src/main/database/db-host/db-host-memory-watchdog.js";
import {
  awaitMemoryPressureClearForAdmission,
  yieldDbHostLoopUnderMemoryPressure,
} from "../src/main/database/db-host/yield-db-host-loop.js";

const HEAP_HIGH = 8 * 1024 * 1024 * 1024;
const RSS_HIGH = 10 * 1024 * 1024 * 1024;
const PARKING_LOG = /parking under memory pressure/;
const PROCEEDING_LOG = /proceeding after 2 memory-pressure waits/;
const ADMISSION_DEFER_LOG = /admission deferring under memory pressure/;
const ADMISSION_ADMITTED_LOG = /admitted after 2 memory-pressure waits/;
const thresholds = {
  warnHeapBytes: HEAP_HIGH,
  rssHighWaterBytes: RSS_HIGH,
};

test("getMemoryPressure is 'ok' when both heap and rss are below the water lines", () => {
  const p = getMemoryPressure({ heapUsed: 1e9, rss: 2e9 }, thresholds);
  assert.equal(p.level, "ok");
});

test("getMemoryPressure is 'high' on heap pressure alone", () => {
  const p = getMemoryPressure({ heapUsed: HEAP_HIGH, rss: 1e9 }, thresholds);
  assert.equal(p.level, "high");
});

test("getMemoryPressure is 'high' on RSS pressure even when heap is low", () => {
  const p = getMemoryPressure({ heapUsed: 500e6, rss: RSS_HIGH }, thresholds);
  assert.equal(p.level, "high");
});

test("yieldDbHostLoopUnderMemoryPressure returns immediately when pressure is ok", async () => {
  let calls = 0;
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => {
      calls += 1;
      return { level: "ok", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 10,
  });
  assert.equal(calls, 1);
});

test("yieldDbHostLoopUnderMemoryPressure parks while high, then proceeds when it clears", async () => {
  let calls = 0;
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => {
      calls += 1;
      return calls <= 2
        ? { level: "high", heapUsed: 0, rss: 0 }
        : { level: "ok", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 10,
  });
  assert.equal(calls, 3);
});

test("yieldDbHostLoopUnderMemoryPressure is bounded: proceeds after maxWaits under sustained pressure", async () => {
  let calls = 0;
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => {
      calls += 1;
      return { level: "high", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 3,
  });
  assert.equal(calls, 4);
});

test("yieldDbHostLoopUnderMemoryPressure logs once on first park and never when pressure is ok", async () => {
  const logs: string[] = [];
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => ({ level: "ok", heapUsed: 0, rss: 0 }),
    delayMs: 1,
    maxWaits: 5,
    log: (m) => logs.push(m),
  });
  assert.equal(logs.length, 0);

  let calls = 0;
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => {
      calls += 1;
      return calls <= 2
        ? { level: "high", heapUsed: 0, rss: 0 }
        : { level: "ok", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 5,
    log: (m) => logs.push(m),
  });
  assert.equal(logs.length, 1);
  assert.match(logs[0], PARKING_LOG);
});

test("yieldDbHostLoopUnderMemoryPressure logs when it exhausts maxWaits and proceeds", async () => {
  const logs: string[] = [];
  await yieldDbHostLoopUnderMemoryPressure({
    getPressure: () => ({ level: "high", heapUsed: 0, rss: 0 }),
    delayMs: 1,
    maxWaits: 2,
    log: (m) => logs.push(m),
  });
  assert.equal(logs.length, 2);
  assert.match(logs[0], PARKING_LOG);
  assert.match(logs[1], PROCEEDING_LOG);
});

test("awaitMemoryPressureClearForAdmission admits immediately when pressure is ok", async () => {
  let calls = 0;
  await awaitMemoryPressureClearForAdmission({
    getPressure: () => {
      calls += 1;
      return { level: "ok", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 10,
  });
  assert.equal(calls, 1);
});

test("awaitMemoryPressureClearForAdmission defers while high, then admits when it clears", async () => {
  let calls = 0;
  await awaitMemoryPressureClearForAdmission({
    getPressure: () => {
      calls += 1;
      return calls <= 2
        ? { level: "high", heapUsed: 0, rss: 0 }
        : { level: "ok", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 10,
  });
  assert.equal(calls, 3);
});

test("awaitMemoryPressureClearForAdmission is bounded: admits after maxWaits under sustained pressure", async () => {
  let calls = 0;
  await awaitMemoryPressureClearForAdmission({
    getPressure: () => {
      calls += 1;
      return { level: "high", heapUsed: 0, rss: 0 };
    },
    delayMs: 1,
    maxWaits: 3,
  });
  assert.equal(calls, 4);
});

test("awaitMemoryPressureClearForAdmission logs once on defer, then on bounded admit", async () => {
  const logs: string[] = [];
  await awaitMemoryPressureClearForAdmission({
    getPressure: () => ({ level: "ok", heapUsed: 0, rss: 0 }),
    delayMs: 1,
    maxWaits: 5,
    log: (m) => logs.push(m),
  });
  assert.equal(logs.length, 0);

  await awaitMemoryPressureClearForAdmission({
    getPressure: () => ({ level: "high", heapUsed: 0, rss: 0 }),
    delayMs: 1,
    maxWaits: 2,
    log: (m) => logs.push(m),
  });
  assert.equal(logs.length, 2);
  assert.match(logs[0], ADMISSION_DEFER_LOG);
  assert.match(logs[1], ADMISSION_ADMITTED_LOG);
});
