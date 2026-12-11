import { EventEmitter } from "node:events";
import type { Pool, PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../acquisition-budget";
import { DB_POOL_ACQUIRE_TIMEOUT_MS } from "../pool-config";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolTelemetrySample,
  setPoolTelemetrySink,
} from "../pool-telemetry";

const ACQUIRE_TIMEOUT_MESSAGE = "timeout exceeded when trying to connect";

type ConnectCallback = (
  err: unknown,
  client: unknown,
  done: () => void
) => void;

class FakePool extends EventEmitter {
  options = { max: 20 };

  totalCount = 0;

  idleCount = 0;

  waitingCount = 0;

  connectImpl: () => Promise<unknown> = () => Promise.resolve({ id: "client" });

  connect(cb?: ConnectCallback): unknown {
    const done = () => undefined;
    if (typeof cb === "function") {
      this.connectImpl().then(
        (client) => cb(null, client, done),
        (err) => cb(err, undefined, done)
      );
      return;
    }
    return this.connectImpl();
  }
}

function makePool(): Pool {
  return new FakePool() as unknown as Pool;
}

function fakeClient(): PoolClient {
  return { id: Math.random() } as unknown as PoolClient;
}

function releasableClient(): PoolClient {
  return {
    id: Math.random(),
    release: () => undefined,
  } as unknown as PoolClient;
}

let samples: PoolTelemetrySample[];

function metricsEmitted(): string[] {
  return samples.map((sample) => sample.metric);
}

beforeEach(() => {
  __resetPoolTelemetryForTests();
  samples = [];
  setPoolTelemetrySink((sample) => samples.push(sample));
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  __resetPoolTelemetryForTests();
  vi.restoreAllMocks();
});

describe("acquire latency", () => {
  it("emits no acquire_wait for a warm-pool hit below the threshold", async () => {
    const pool = makePool();
    instrumentPool(pool);

    await pool.connect();

    expect(metricsEmitted()).not.toContain("db_pool_acquire_wait");
  });

  it("emits acquire_wait when the acquisition actually waited", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "client" }), 250);
      });
    instrumentPool(pool);

    const pending = pool.connect();
    await vi.advanceTimersByTimeAsync(250);
    await pending;

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait).toBeDefined();
    expect(wait?.value).toBeGreaterThanOrEqual(250);
  });

  it("reports counters as they were at entry, not as they are once the queue drained", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = 20;
    fake.idleCount = 0;
    fake.waitingCount = 9;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => {
          fake.waitingCount = 0;
          fake.idleCount = 5;
          resolve({ id: "client" });
        }, 50);
      });
    instrumentPool(pool);

    const pending = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await pending;

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait?.waitingCount).toBe(9);
    expect(wait?.idle).toBe(0);
  });

  it("never throttles an acquire that was saturated at entry", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;

    fake.totalCount = 1;
    fake.idleCount = 1;
    fake.waitingCount = 0;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "cold" }), 50);
      });
    instrumentPool(pool);
    const cold = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await cold;
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_wait")
    ).toHaveLength(1);

    samples.length = 0;
    fake.totalCount = 20;
    fake.idleCount = 0;
    fake.waitingCount = 3;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "contended" }), 100);
      });
    const contended = pool.connect();
    await vi.advanceTimersByTimeAsync(100);
    await contended;

    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_wait")
    ).toHaveLength(1);
  });

  it("still throttles repeated unsaturated waits", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = 1;
    fake.idleCount = 1;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "cold" }), 50);
      });
    instrumentPool(pool);

    const first = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await first;
    samples.length = 0;

    const second = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await second;

    expect(metricsEmitted()).not.toContain("db_pool_acquire_wait");
  });

  it("carries pool counters and poolMax as attributes, not tags", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = 20;
    fake.idleCount = 0;
    fake.waitingCount = 7;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "client" }), 50);
      });
    instrumentPool(pool);

    const pending = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await pending;

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait).toMatchObject({
      poolMax: 20,
      waitingCount: 7,
      inUse: 20,
      idle: 0,
      total: 20,
    });
  });
});

describe("acquire wait saturation", () => {
  function waitingPool(counters: {
    total: number;
    idle: number;
    waiting: number;
  }): Pool {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = counters.total;
    fake.idleCount = counters.idle;
    fake.waitingCount = counters.waiting;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "client" }), 50);
      });
    return instrumentPool(pool);
  }

  async function acquireOnce(pool: Pool): Promise<PoolTelemetrySample> {
    const pending = pool.connect();
    await vi.advanceTimersByTimeAsync(50);
    await pending;
    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    if (!wait) {
      throw new Error("expected an acquire_wait sample");
    }
    return wait;
  }

  it("marks a wait against a pool with nothing left to give as saturated", async () => {
    const wait = await acquireOnce(
      waitingPool({ total: 20, idle: 0, waiting: 3 })
    );

    expect(wait.saturated).toBe(true);
  });

  it("marks a wait paid while a connection was free as NOT saturated", async () => {
    const wait = await acquireOnce(
      waitingPool({ total: 20, idle: 5, waiting: 0 })
    );

    expect(wait.saturated).toBe(false);
  });

  it("marks the first caller to queue saturated, before waitingCount has moved", async () => {
    const wait = await acquireOnce(
      waitingPool({ total: 20, idle: 0, waiting: 0 })
    );

    expect(wait.saturated).toBe(true);
  });

  it("does not call a pool below its ceiling saturated just because idle is 0", async () => {
    const wait = await acquireOnce(
      waitingPool({ total: 5, idle: 0, waiting: 0 })
    );

    expect(wait.saturated).toBe(false);
  });

  function timingOutPool(counters: {
    total: number;
    idle: number;
    waiting: number;
  }): Pool {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = counters.total;
    fake.idleCount = counters.idle;
    fake.waitingCount = counters.waiting;
    fake.connectImpl = () => Promise.reject(new Error(ACQUIRE_TIMEOUT_MESSAGE));
    return instrumentPool(pool);
  }

  it("carries the flag on the wait recorded for an acquire timeout", async () => {
    const pool = timingOutPool({ total: 20, idle: 0, waiting: 9 });

    await expect(pool.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait?.saturated).toBe(true);
  });

  it("does not assume a timeout means the pool was starved", async () => {
    const pool = timingOutPool({ total: 5, idle: 0, waiting: 0 });

    await expect(pool.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait?.saturated).toBe(false);
  });

  it("leaves the steady-state gauges without the flag", async () => {
    const pool = waitingPool({ total: 20, idle: 0, waiting: 3 });
    await acquireOnce(pool);

    const gauge = samples.find((s) => s.metric === "db_pool_in_use");
    expect(gauge).toBeDefined();
    expect(gauge).not.toHaveProperty("saturated");
    expect(gauge).not.toHaveProperty("permitQueued");
  });

  it("labels only the caller that queued for its unit of work's permit", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = 2;
    fake.idleCount = 1;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(releasableClient()), 50);
      });
    instrumentPool(gateDbAcquisitions(pool));

    await withDbAcquisitionBudget(async () => {
      const first = pool.connect();
      const second = pool.connect();
      await vi.advanceTimersByTimeAsync(50);
      const held = await first;
      await vi.advanceTimersByTimeAsync(1200);
      held.release();
      await vi.advanceTimersByTimeAsync(50);
      (await second).release();
    }, createDbAcquisitionBudget(1));

    const waits = samples.filter((s) => s.metric === "db_pool_acquire_wait");
    expect(waits.map((wait) => wait.permitQueued)).toEqual([false, true]);
    expect(waits.map((wait) => wait.saturated)).toEqual([false, false]);
  });

  it("does not label a wait on a pool the gate was never installed on", async () => {
    const budget = createDbAcquisitionBudget(1);
    budget.inUse = 1;
    const pool = waitingPool({ total: 2, idle: 1, waiting: 0 });

    const wait = await withDbAcquisitionBudget(() => acquireOnce(pool), budget);

    expect(wait.permitQueued).toBe(false);
  });
});

describe("acquire timeout", () => {
  it("emits acquire_timeout and rethrows so the caller still fails", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () => Promise.reject(new Error(ACQUIRE_TIMEOUT_MESSAGE));
    instrumentPool(pool);

    await expect(pool.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    const timeout = samples.find((s) => s.metric === "db_pool_acquire_timeout");
    expect(timeout).toBeDefined();
    expect(timeout?.count).toBe(1);
  });

  it("also records the wait, so the distribution is not truncated at its worst end", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () =>
      new Promise((_resolve, reject) => {
        setTimeout(
          () => reject(new Error(ACQUIRE_TIMEOUT_MESSAGE)),
          DB_POOL_ACQUIRE_TIMEOUT_MS
        );
      });
    instrumentPool(pool);

    const pending = pool.connect();
    const assertion = expect(pending).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);
    await assertion;

    const wait = samples.find((s) => s.metric === "db_pool_acquire_wait");
    expect(wait?.value).toBeGreaterThanOrEqual(DB_POOL_ACQUIRE_TIMEOUT_MS);
  });

  it("aggregates the direct warning per window while the metric counts every timeout", async () => {
    vi.setSystemTime(new Date("2026-08-10T00:00:00.000Z"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () => Promise.reject(new Error(ACQUIRE_TIMEOUT_MESSAGE));
    instrumentPool(pool);

    for (let i = 0; i < 4; i += 1) {
      await expect(pool.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);
    }

    const reports = warn.mock.calls
      .map(([first]) => (typeof first === "string" ? first : ""))
      .filter((line) => line.includes('"db_pool.acquire_timeout"'));
    expect(reports).toHaveLength(1);
    const report = JSON.parse(reports[0]) as {
      message: string;
      suppressedSinceLastReport: number;
    };
    expect(report.message).toContain(ACQUIRE_TIMEOUT_MESSAGE);
    expect(report.suppressedSinceLastReport).toBe(0);
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_timeout")
    ).toHaveLength(4);

    vi.setSystemTime(new Date("2026-08-10T00:00:10.000Z"));
    await expect(pool.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    const later = warn.mock.calls
      .map(([first]) => (typeof first === "string" ? first : ""))
      .filter((line) => line.includes('"db_pool.acquire_timeout"'));
    expect(later).toHaveLength(2);
    expect(
      (JSON.parse(later[1]) as { suppressedSinceLastReport: number })
        .suppressedSinceLastReport
    ).toBe(3);
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_timeout")
    ).toHaveLength(5);
  });

  it("states on each warning the cause its caller's arrival supports, keeping the monitored literal", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const starved = makePool();
    Object.assign(starved, { totalCount: 20, idleCount: 0, waitingCount: 9 });
    (starved as unknown as FakePool).connectImpl = () =>
      Promise.reject(new Error(ACQUIRE_TIMEOUT_MESSAGE));
    instrumentPool(starved);
    await expect(starved.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    await vi.advanceTimersByTimeAsync(10_000);
    const roomy = makePool();
    Object.assign(roomy, { totalCount: 20, idleCount: 5, waitingCount: 0 });
    (roomy as unknown as FakePool).connectImpl = () =>
      Promise.reject(new Error(ACQUIRE_TIMEOUT_MESSAGE));
    instrumentPool(roomy);
    await expect(roomy.connect()).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);

    await vi.advanceTimersByTimeAsync(10_000);
    const gated = makePool();
    Object.assign(gated, { totalCount: 2, idleCount: 1, waitingCount: 0 });
    (gated as unknown as FakePool).connectImpl = () =>
      Promise.resolve(releasableClient());
    instrumentPool(gateDbAcquisitions(gated));
    await withDbAcquisitionBudget(async () => {
      const held = await gated.connect();
      const blocked = expect(gated.connect()).rejects.toThrow(
        ACQUIRE_TIMEOUT_MESSAGE
      );
      await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);
      await blocked;
      held.release();
    }, createDbAcquisitionBudget(1));

    const reports = warn.mock.calls
      .map(([first]) => (typeof first === "string" ? first : ""))
      .filter((line) => line.includes('"db_pool.acquire_timeout"'))
      .map(
        (line) =>
          JSON.parse(line) as {
            message: string;
            saturated: boolean;
            permitQueued: boolean;
          }
      );
    expect(
      reports.map(({ saturated, permitQueued }) => ({
        saturated,
        permitQueued,
      }))
    ).toEqual([
      { saturated: true, permitQueued: false },
      { saturated: false, permitQueued: false },
      { saturated: false, permitQueued: true },
    ]);
    for (const report of reports) {
      expect(report.message).toContain(ACQUIRE_TIMEOUT_MESSAGE);
    }
    const causes = reports.map(({ message }) =>
      message.slice(message.indexOf(ACQUIRE_TIMEOUT_MESSAGE))
    );
    expect(new Set(causes).size).toBe(3);
    expect(
      samples
        .filter((s) => s.metric === "db_pool_acquire_wait")
        .map((wait) => wait.permitQueued)
    ).toEqual([false, false, true]);
  });

  it("does not count pg's handshake timeout as an acquire timeout", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () =>
      Promise.reject(
        new Error("Connection terminated due to connection timeout")
      );
    instrumentPool(pool);

    await expect(pool.connect()).rejects.toThrow("Connection terminated");

    expect(metricsEmitted()).not.toContain("db_pool_acquire_timeout");
  });
});

describe("failed acquisition (ISS-14713)", () => {
  it("emits a refused connect below the threshold as db_pool_acquire_refused with its SQLSTATE, never as a wait", async () => {
    const pool = makePool();
    const refusal = tooManyConnections();
    (pool as unknown as FakePool).connectImpl = () => Promise.reject(refusal);
    instrumentPool(pool);

    await expect(pool.connect()).rejects.toBe(refusal);

    expect(samples.filter((s) => s.metric === "db_pool_acquire_wait")).toEqual(
      []
    );
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_refused")
    ).toEqual([
      expect.objectContaining({
        value: 0,
        errorCode: TOO_MANY_CONNECTIONS,
        saturated: false,
        permitQueued: false,
        unreachable: false,
      }),
    ]);
  });

  it("keeps a successful sub-second wait on db_pool_acquire_wait and does not throttle a refusal behind it", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    instrumentPool(pool);
    let grant: (client: unknown) => void = () => undefined;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        grant = resolve;
      });
    const first = pool.connect();
    await vi.advanceTimersByTimeAsync(250);
    grant({ id: "client" });
    await first;

    fake.connectImpl = () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(tooManyConnections()), 50);
      });
    const refused = pool.connect();
    const assertion = expect(refused).rejects.toThrow("too many connections");
    await vi.advanceTimersByTimeAsync(50);
    await assertion;

    const waits = samples.filter((s) => s.metric === "db_pool_acquire_wait");
    expect(waits).toEqual([expect.objectContaining({ value: 250 })]);
    expect(waits[0]).not.toHaveProperty("errorCode");
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_refused")
    ).toEqual([
      expect.objectContaining({ value: 50, errorCode: TOO_MANY_CONNECTIONS }),
    ]);
  });

  it("keeps a refusal from a reachable pool off db_pool_acquire_wait even past the always-emit wait", async () => {
    const pool = makePool();
    (pool as unknown as FakePool).connectImpl = () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject(tooManyConnections()), 1000);
      });
    instrumentPool(pool);

    const refused = pool.connect();
    const assertion = expect(refused).rejects.toThrow("too many connections");
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;

    expect(samples.filter((s) => s.metric === "db_pool_acquire_wait")).toEqual(
      []
    );
    expect(
      samples.filter((s) => s.metric === "db_pool_acquire_refused")
    ).toEqual([
      expect.objectContaining({
        value: 1000,
        errorCode: TOO_MANY_CONNECTIONS,
        unreachable: false,
      }),
    ]);
  });

  it("omits errorCode on a failure whose error carries no code", async () => {
    const pool = makePool();
    (pool as unknown as FakePool).connectImpl = () =>
      Promise.reject(new Error("Connection terminated unexpectedly"));
    instrumentPool(pool);

    await expect(pool.connect()).rejects.toThrow("Connection terminated");

    const refused = samples.find((s) => s.metric === "db_pool_acquire_refused");
    expect(refused).toBeDefined();
    expect(refused).not.toHaveProperty("errorCode");
  });
});

describe("connect wrapper contract", () => {
  it("forwards all three callback args, including done", async () => {
    const pool = makePool();
    instrumentPool(pool);

    const received: unknown[] = [];
    (pool.connect as unknown as (cb: ConnectCallback) => void)(
      (err, client, done) => {
        received.push(err, client, done);
      }
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(received).toHaveLength(3);
    expect(typeof received[2]).toBe("function");
  });

  it("never lets a throwing sink break a query", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.connectImpl = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ id: "client" }), 50);
      });
    setPoolTelemetrySink(() => {
      throw new Error("sink exploded");
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    instrumentPool(pool);

    const pending = pool.connect();
    await vi.advanceTimersByTimeAsync(50);

    await expect(pending).resolves.toBeDefined();
  });

  it("is idempotent — re-instrumenting does not stack wrappers or listeners", () => {
    const pool = makePool();
    instrumentPool(pool);
    const afterFirst = pool.connect;
    instrumentPool(pool);

    expect(pool.connect).toBe(afterFirst);
    expect((pool as unknown as FakePool).listenerCount("acquire")).toBe(1);
  });
});

describe("checkout duration", () => {
  it("emits once on release, using the acquire→release span", () => {
    const pool = makePool();
    instrumentPool(pool);
    const client = fakeClient();

    pool.emit("acquire", client);
    vi.advanceTimersByTime(5000);
    pool.emit("release", undefined, client);

    const checkouts = samples.filter(
      (s) => s.metric === "db_pool_checkout_duration"
    );
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]?.value).toBeGreaterThanOrEqual(5000);
  });

  it("emits on remove when the client never released", () => {
    const pool = makePool();
    instrumentPool(pool);
    const client = fakeClient();

    pool.emit("acquire", client);
    vi.advanceTimersByTime(300_000);
    pool.emit("remove", client);

    const checkouts = samples.filter(
      (s) => s.metric === "db_pool_checkout_duration"
    );
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]?.value).toBeGreaterThanOrEqual(300_000);
  });

  it("does not double-count when release is followed by a later remove", () => {
    const pool = makePool();
    instrumentPool(pool);
    const client = fakeClient();

    pool.emit("acquire", client);
    vi.advanceTimersByTime(2000);
    pool.emit("release", undefined, client);
    vi.advanceTimersByTime(10 * 60 * 1000);
    pool.emit("remove", client);

    const checkouts = samples.filter(
      (s) => s.metric === "db_pool_checkout_duration"
    );
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]?.value).toBeLessThan(10_000);
  });

  it("emits nothing for a client removed without ever being acquired", () => {
    const pool = makePool();
    instrumentPool(pool);

    pool.emit("remove", fakeClient());

    expect(metricsEmitted()).not.toContain("db_pool_checkout_duration");
  });
});

describe("utilization gauges", () => {
  it("samples pool shape at connect entry, then throttles", async () => {
    const pool = makePool();
    const fake = pool as unknown as FakePool;
    fake.totalCount = 12;
    fake.idleCount = 4;
    fake.waitingCount = 0;
    instrumentPool(pool);

    await pool.connect();

    expect(metricsEmitted()).toEqual(
      expect.arrayContaining([
        "db_pool_in_use",
        "db_pool_idle",
        "db_pool_total",
        "db_pool_wait_queue_depth",
      ])
    );
    expect(samples.find((s) => s.metric === "db_pool_in_use")?.value).toBe(8);

    samples.length = 0;
    await pool.connect();
    expect(samples).toHaveLength(0);

    vi.advanceTimersByTime(10_000);
    await pool.connect();
    expect(metricsEmitted()).toContain("db_pool_in_use");
  });

  it("reports the DATABASE_URL branch's effective max of 10, not the fake's default of 20", async () => {
    const pool = makePool();
    (pool as unknown as FakePool).options = { max: 10 };
    instrumentPool(pool);

    await pool.connect();

    expect(samples.find((s) => s.metric === "db_pool_in_use")?.poolMax).toBe(
      10
    );
  });
});

describe("unregistered sink", () => {
  it("drops samples without throwing, and says so exactly once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setPoolTelemetrySink(null);
    const pool = makePool();
    instrumentPool(pool);

    await expect(pool.connect()).resolves.toBeDefined();
    await vi.advanceTimersByTimeAsync(10_000);
    await pool.connect();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      "db_pool_telemetry.sink_missing"
    );
  });
});

const TOO_MANY_CONNECTIONS = "53300";

function tooManyConnections(): Error {
  return Object.assign(
    new Error('too many connections for role "vercel_iam"'),
    { code: TOO_MANY_CONNECTIONS }
  );
}
