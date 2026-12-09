import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSchemaBootstrapHook, withDb } from "../index";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolTelemetrySample,
  setPoolTelemetrySink,
} from "../pool-telemetry";

const POOL_TELEMETRY_SINK_KEY = Symbol.for(
  "closedloop.database.poolTelemetrySink"
);

const ENV_KEYS = ["DATABASE_URL", "PGHOST", "PGSCHEMA", "PGUSER"] as const;

const GAUGE_CADENCE_MS = 10_000;

const mocks = vi.hoisted(() => {
  class MockPool {
    options = { max: 10 };

    totalCount = 0;

    idleCount = 0;

    waitingCount = 0;

    // pg-pool's client class, which the unreachable retry extends (ISS-10819).
    Client = class {
      connect(): void {
        // This mock hands out clients from `connect` without a handshake.
      }
    };

    on() {
      return this;
    }

    connect(cb?: (err: unknown, client: unknown, done: () => void) => void) {
      const client = { release: () => undefined };
      if (typeof cb === "function") {
        cb(null, client, () => undefined);
        return;
      }
      return Promise.resolve(client);
    }
  }

  class MockPrismaPg {}
  class MockPrismaClient {}

  return { MockPool, MockPrismaClient, MockPrismaPg };
});

vi.mock("pg", () => ({ default: { Pool: mocks.MockPool } }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: mocks.MockPrismaPg }));
vi.mock("../generated/client", () => ({
  PrismaClient: mocks.MockPrismaClient,
}));

let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>;

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.DATABASE_URL = "postgresql://user:pw@localhost:5432/app";
  __resetPoolTelemetryForTests();
  setSchemaBootstrapHook(null);
  resetDatabaseGlobals();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  __resetPoolTelemetryForTests();
  setSchemaBootstrapHook(null);
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  resetDatabaseGlobals();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("pool telemetry sink across module instances (ISS-6942)", () => {
  it("delivers samples to a sink registered on another module instance", async () => {
    vi.resetModules();
    const registrar = await import("../pool-telemetry");

    expect(registrar.setPoolTelemetrySink).not.toBe(setPoolTelemetrySink);

    const samples: PoolTelemetrySample[] = [];
    registrar.setPoolTelemetrySink((sample) => samples.push(sample));

    const pool = new mocks.MockPool();
    instrumentPool(pool as never);
    await (pool.connect() as Promise<unknown>);

    expect(samples.map((sample) => sample.metric)).toContain("db_pool_in_use");
  });

  it("clears the sink for every module instance", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const registrar = await import("../pool-telemetry");
    const sink = vi.fn();
    registrar.setPoolTelemetrySink(sink);

    const beforeClear = new mocks.MockPool();
    instrumentPool(beforeClear as never);
    await (beforeClear.connect() as Promise<unknown>);
    expect(sink).toHaveBeenCalled();
    const callsBeforeClear = sink.mock.calls.length;

    registrar.setPoolTelemetrySink(null);

    vi.advanceTimersByTime(GAUGE_CADENCE_MS);
    const afterClear = new mocks.MockPool();
    instrumentPool(afterClear as never);
    await (afterClear.connect() as Promise<unknown>);

    expect(sink).toHaveBeenCalledTimes(callsBeforeClear);
  });
});

describe("slot value contract (ISS-6942)", () => {
  it("treats a non-callable value in the slot as no sink", async () => {
    (globalThis as Record<symbol, unknown>)[POOL_TELEMETRY_SINK_KEY] =
      "not-a-sink";

    const pool = new mocks.MockPool();
    instrumentPool(pool as never);

    await expect(pool.connect() as Promise<unknown>).resolves.toBeDefined();
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("db_pool_telemetry.sink_missing")
    );
  });
});

describe("schema bootstrap hook across module instances (ISS-6942)", () => {
  it("runs a hook registered on another module instance", async () => {
    vi.resetModules();
    const registrar = await import("../index");

    expect(registrar.setSchemaBootstrapHook).not.toBe(setSchemaBootstrapHook);

    const hook = vi.fn(() => Promise.resolve());
    registrar.setSchemaBootstrapHook(hook);

    await withDb(() => null);

    expect(hook).toHaveBeenCalledTimes(1);
  });

  it("clears the hook for every module instance", async () => {
    vi.resetModules();
    const registrar = await import("../index");
    const hook = vi.fn(() => Promise.resolve());
    registrar.setSchemaBootstrapHook(hook);

    await withDb(() => null);
    expect(hook).toHaveBeenCalledTimes(1);

    registrar.setSchemaBootstrapHook(null);
    resetDatabaseGlobals();

    await withDb(() => null);

    expect(hook).toHaveBeenCalledTimes(1);
  });
});

describe("browser runtimes (ISS-6942)", () => {
  it("ignores a sink planted on globalThis by browser-side code", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../pool-telemetry");
    const planted = vi.fn();
    (globalThis as Record<symbol, unknown>)[POOL_TELEMETRY_SINK_KEY] = planted;

    const pool = new mocks.MockPool();
    browserModule.instrumentPool(pool as never);
    await (pool.connect() as Promise<unknown>);

    expect(planted).not.toHaveBeenCalled();
  });

  it("still honors a planted sink on the server, so the gate is what differs", async () => {
    vi.resetModules();
    const serverModule = await import("../pool-telemetry");
    const planted = vi.fn();
    (globalThis as Record<symbol, unknown>)[POOL_TELEMETRY_SINK_KEY] = planted;

    const pool = new mocks.MockPool();
    serverModule.instrumentPool(pool as never);
    await (pool.connect() as Promise<unknown>);

    expect(planted).toHaveBeenCalled();
  });

  it("does not write the slot from a browser runtime", async () => {
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../pool-telemetry");

    browserModule.setPoolTelemetrySink(vi.fn());

    const pool = new mocks.MockPool();
    instrumentPool(pool as never);
    await (pool.connect() as Promise<unknown>);

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("db_pool_telemetry.sink_missing")
    );
  });

  it("does not clear the slot from a browser runtime", async () => {
    const planted = vi.fn();
    (globalThis as Record<symbol, unknown>)[POOL_TELEMETRY_SINK_KEY] = planted;
    vi.stubGlobal("window", {});
    vi.resetModules();
    const browserModule = await import("../pool-telemetry");

    browserModule.setPoolTelemetrySink(null);

    const pool = new mocks.MockPool();
    instrumentPool(pool as never);
    await (pool.connect() as Promise<unknown>);

    expect(planted).toHaveBeenCalled();
  });
});

function resetDatabaseGlobals() {
  const globals = globalThis as typeof globalThis & {
    pool?: unknown;
    prisma?: unknown;
    signer?: unknown;
  };
  globals.pool = null;
  globals.prisma = null;
  globals.signer = null;
}
