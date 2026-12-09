import { EventEmitter } from "node:events";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
} from "../pool-config";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolWarning,
  setPoolWarningWriter,
} from "../pool-telemetry";

class StubClient extends EventEmitter {
  connect(cb: (err: Error | null, client: StubClient) => void): void {
    process.nextTick(() => cb(null, this));
  }

  query(): Promise<{ rows: unknown[] }> {
    return Promise.resolve({ rows: [] });
  }

  end(cb?: () => void): Promise<void> {
    cb?.();
    return Promise.resolve();
  }

  release(): void {}
}

const ACQUIRE_TIMEOUT_MESSAGE = "timeout exceeded when trying to connect";
const EPOCH = new Date("2026-08-10T00:00:00.000Z");

function timeoutLinesOnStderr(warn: {
  mock: { calls: unknown[][] };
}): string[] {
  return warn.mock.calls
    .map(([first]) => (typeof first === "string" ? first : ""))
    .filter((line) => line.includes('"db_pool.acquire_timeout"'));
}

async function saturate(
  config: Record<string, unknown>
): Promise<{ pool: pg.Pool; queued: Promise<unknown> }> {
  const pool = new pg.Pool({
    Client: StubClient as unknown as typeof pg.Client,
    max: 1,
    ...config,
  });
  await pool.connect();
  return { pool, queued: pool.connect() };
}

beforeEach(() => {
  __resetPoolTelemetryForTests();
  vi.useFakeTimers();
  vi.setSystemTime(EPOCH);
});

afterEach(() => {
  vi.useRealTimers();
  __resetPoolTelemetryForTests();
  vi.restoreAllMocks();
});

describe("pg pool acquire timeout", () => {
  it("rejects a queued caller with the classified error once the bound elapses", async () => {
    const { queued } = await saturate({
      connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
    });

    let settled = false;
    const assertion = expect(queued).rejects.toThrow(ACQUIRE_TIMEOUT_MESSAGE);
    queued.catch(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(settled).toBe(true);
  });

  it("never settles a queued caller when no timeout is configured", async () => {
    const { pool, queued } = await saturate({});

    let settled = false;
    queued.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS * 10);

    expect(settled).toBe(false);
    expect(pool.waitingCount).toBe(1);
  });
});

describe("pool acquire timeout reporting", () => {
  it("reports every timeout on stderr with the monitored phrase, even with no telemetry sink", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const { pool, queued } = await saturate({
      connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
    });
    instrumentPool(pool);
    const requeued = pool.connect();

    const assertions = Promise.allSettled([queued, requeued]);
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);
    await assertions;

    const reports = timeoutLinesOnStderr(warn);

    expect(reports).toHaveLength(1);
    const report = JSON.parse(reports[0]) as {
      level: string;
      status: string;
      message: string;
      waitedMs: number;
      poolMax: number;
      waitingCount: number;
    };
    expect(report.level).toBe("warn");
    expect(report.status).toBe("warn");
    expect(report.message).toContain(ACQUIRE_TIMEOUT_MESSAGE);
    expect(report.waitedMs).toBeGreaterThanOrEqual(DB_POOL_ACQUIRE_TIMEOUT_MS);
    expect(report.poolMax).toBe(1);
    expect(report.waitingCount).toBeGreaterThanOrEqual(1);
  });
});

describe("pool warning writer (ISS-5853)", () => {
  async function timeOutOneCaller(): Promise<void> {
    const { pool, queued } = await saturate({
      connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
    });
    instrumentPool(pool);
    const settled = Promise.allSettled([queued, pool.connect()]);
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);
    await settled;
  }

  it("hands the timeout warning to a registered writer instead of stderr", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const written: PoolWarning[] = [];
    setPoolWarningWriter((warning) => written.push(warning));

    await timeOutOneCaller();

    const timeout = written.find(
      (warning) => warning.event === "db_pool.acquire_timeout"
    );
    expect(timeout).toMatchObject({
      level: "warn",
      status: "warn",
      poolMax: 1,
    });
    expect(timeout?.message).toContain(ACQUIRE_TIMEOUT_MESSAGE);
    expect(timeout?.waitedMs).toBeGreaterThanOrEqual(
      DB_POOL_ACQUIRE_TIMEOUT_MS
    );
    expect(timeoutLinesOnStderr(warn)).toHaveLength(0);
  });

  it("falls back to stderr when the writer throws, keeping the stderr copy", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    setPoolWarningWriter(() => {
      throw new Error("logger down");
    });

    await timeOutOneCaller();

    const lines = timeoutLinesOnStderr(warn);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).message).toContain(ACQUIRE_TIMEOUT_MESSAGE);
  });
});

describe("pool-config contract", () => {
  it("keeps the DATABASE_URL ceiling at pg's default rather than raising it", () => {
    expect(DB_POOL_MAX_DATABASE_URL_DEFAULT).toBe(10);
  });

  it("keeps the acquire bound at the 30s the monitor runbook documents", () => {
    expect(DB_POOL_ACQUIRE_TIMEOUT_MS).toBe(30_000);
  });
});
