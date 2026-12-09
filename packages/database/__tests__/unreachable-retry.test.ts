import type pg from "pg";
import type { PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../acquisition-budget";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_ACQUIRE_TIMEOUT_MS,
  DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
  DB_POOL_UNREACHABLE_RETRY_DELAY_MS,
} from "../pool-config";
import { isPoolUnreachable } from "../pool-reachability";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolTelemetrySample,
  type PoolWarning,
  setPoolTelemetrySink,
  setPoolWarningWriter,
} from "../pool-telemetry";
import { retryAcquisitionsWhileUnreachable } from "../unreachable-retry";
import {
  createScriptedPool,
  type ScriptedServer,
  ServerMode,
} from "./support/scripted-pg-client";
import { errorMessage, track } from "./support/track-settlement";

/**
 * ISS-10819: the approved A + C remedy, driven through the production chain
 * (`getPool`'s retry → gate → instrument) on a REAL pg-pool with a scripted
 * server, so the 30s queue and handshake timers and their messages are pg's
 * own. Fake timers; every bound is read from `pool-config`. `Math.random` is
 * pinned at its midpoint, so each retry pause is exactly the measured delay
 * unless a case says otherwise.
 */

const EPOCH = new Date("2026-12-01T05:36:51.500Z");
const MIDPOINT = 0.5;
const UNREACHABLE_EVENT = "db_pool.unreachable";

let server: ScriptedServer;
let samples: PoolTelemetrySample[];
let warnings: PoolWarning[];

beforeEach(() => {
  __resetPoolTelemetryForTests();
  vi.useFakeTimers();
  vi.setSystemTime(EPOCH);
  vi.spyOn(Math, "random").mockReturnValue(MIDPOINT);
  server = { mode: ServerMode.Up, handshakes: 0 };
  samples = [];
  warnings = [];
  setPoolTelemetrySink((sample) => samples.push(sample));
  setPoolWarningWriter((warning) => warnings.push(warning));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  __resetPoolTelemetryForTests();
});

describe("a pool that cannot open connections (ISS-10819)", () => {
  it("serves a connecting caller and a queued one when the server is back at 60s, with no acquire timeout", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.Blackhole;
    recoverAt(60_000);

    const connecting = track(pool.connect().then(releaseBack));
    const queued = track(pool.connect().then(releaseBack));
    await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);

    expect(connecting.outcome).toBe("resolved");
    expect(queued.outcome).toBe("resolved");
    expect(connecting.settledAfterMs).toBe(60_000);
    expect(queued.settledAfterMs).toBe(60_000);
    expect(metric("db_pool_acquire_timeout")).toEqual([]);
    expect(metric("db_pool_acquire_wait")).toEqual([
      expect.objectContaining({ value: 60_000, unreachable: true }),
      expect.objectContaining({ value: 60_000, unreachable: true }),
    ]);
    expect(reachabilityLines()).toEqual([
      expect.objectContaining({ unreachable: true }),
      expect.objectContaining({ unreachable: false, unreachableMs: 30_000 }),
    ]);
  });

  it("lets a same-tick permit wait outlast 30s while its sibling's handshake hangs, with no acquire timeout", async () => {
    const pool = productionChain(2, { retryAuthFailures: true });
    server.mode = ServerMode.Blackhole;
    recoverAt(60_000);

    await withDbAcquisitionBudget(async () => {
      const holder = track(pool.connect().then(releaseBack));
      const permitWaiter = track(pool.connect().then(releaseBack));
      await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);

      expect(holder.outcome).toBe("resolved");
      expect(permitWaiter.outcome).toBe("resolved");
      expect(permitWaiter.settledAfterMs).toBeLessThan(
        DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS
      );
    }, createDbAcquisitionBudget(1));

    expect(metric("db_pool_acquire_timeout")).toEqual([]);
  });

  it("fails both callers at the budget with the last connection error, never the saturation literal", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.Blackhole;

    const connecting = track(pool.connect());
    const queued = track(pool.connect());
    await vi.advanceTimersByTimeAsync(
      DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS - 1
    );
    expect(connecting.outcome).toBe("pending");
    expect(queued.outcome).toBe("pending");

    await vi.advanceTimersByTimeAsync(1);

    for (const caller of [connecting, queued]) {
      expect(caller.outcome).toBe("rejected");
      expect(caller.settledAfterMs).toBe(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);
      expect(errorMessage(caller.error)).toBe(
        "Connection terminated due to connection timeout"
      );
    }
    expect(metric("db_pool_acquire_timeout")).toEqual([]);
    expect(metric("db_pool_acquire_wait")).toEqual([
      expect.objectContaining({
        value: DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
        unreachable: true,
      }),
      expect.objectContaining({
        value: DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
        unreachable: true,
      }),
    ]);
    expect(metric("db_pool_acquire_refused")).toEqual([
      expect.objectContaining({
        value: DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
        unreachable: true,
      }),
      expect.objectContaining({
        value: DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
        unreachable: true,
      }),
    ]);
  });

  it("retries a queued caller whose own handshake pg-pool started, timed out the caller, then lost", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    const holder = await pool.connect();
    const queued = track(pool.connect());
    server.mode = ServerMode.Blackhole;
    // The held connection dies, so pg-pool opens one for the queued caller,
    // which never answers; its queue timer expires during that handshake.
    await vi.advanceTimersByTimeAsync(SLOT_FREED_AFTER_MS);
    holder.release(new Error("Connection terminated unexpectedly"));

    await vi.advanceTimersByTimeAsync(
      SLOT_FREED_AFTER_MS + DB_POOL_ACQUIRE_TIMEOUT_MS
    );

    expect(isPoolUnreachable(pool)).toBe(true);
    expect(queued.outcome).toBe("pending");
    expect(metric("db_pool_acquire_timeout")).toEqual([]);
  });

  it("stops retrying fast refusals within the budget and rethrows the refusal", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.Refuse;

    const caller = track(pool.connect());
    await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);

    expect(caller.outcome).toBe("rejected");
    expect(errorCodeOf(caller.error)).toBe("ECONNREFUSED");
    expect(metric("db_pool_acquire_timeout")).toEqual([]);
  });

  it("draws each retry pause from [0, 2x) the measured delay, so callers stop retrying on one beat", async () => {
    vi.mocked(Math.random).mockReturnValue(MIDPOINT / 2);
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.Refuse;

    track(pool.connect());
    await vi.advanceTimersByTimeAsync(0);
    expect(server.handshakes).toBe(1);

    await vi.advanceTimersByTimeAsync(
      DB_POOL_UNREACHABLE_RETRY_DELAY_MS / 2 - 1
    );
    expect(server.handshakes).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.handshakes).toBe(2);
  });

  it("gives a permit waiter granted late only what is left of its own budget", async () => {
    const pool = productionChain(2, { retryAuthFailures: true });
    server.mode = ServerMode.Refuse;

    await withDbAcquisitionBudget(async () => {
      const holder = track(pool.connect());
      await vi.advanceTimersByTimeAsync(WAITER_ARRIVES_AFTER_MS);
      const permitWaiter = track(pool.connect());
      await vi.advanceTimersByTimeAsync(
        DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS - 1
      );

      expect(holder.outcome).toBe("rejected");
      expect(permitWaiter.outcome).toBe("pending");
      await vi.advanceTimersByTimeAsync(1);
      expect(permitWaiter.outcome).toBe("rejected");
      expect(permitWaiter.settledAfterMs).toBe(
        DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS
      );
      expect(errorCodeOf(permitWaiter.error)).toBe("ECONNREFUSED");
    }, createDbAcquisitionBudget(1));
  });

  it("retries IAM 28000 during the window, then succeeds", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.AuthFail;
    recoverAt(14_200);

    const caller = track(pool.connect().then(releaseBack));
    await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);

    expect(caller.outcome).toBe("resolved");
    expect(reachabilityLines()[0]).toMatchObject({
      unreachable: true,
      errorCode: "28000",
    });
  });

  it("fails 28000 at once on a password pool, where it means a wrong password", async () => {
    const pool = productionChain(1, { retryAuthFailures: false });
    server.mode = ServerMode.AuthFail;

    const caller = track(pool.connect());
    await vi.advanceTimersByTimeAsync(0);

    expect(caller.outcome).toBe("rejected");
    expect(caller.settledAfterMs).toBe(0);
    expect(errorCodeOf(caller.error)).toBe("28000");
    expect(reachabilityLines()).toEqual([]);
  });
});

describe("a reachable, saturated pool (ISS-10819 AC2)", () => {
  it("still fails a queued caller at 30s with the saturation literal and the monitored event", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    await pool.connect();

    const queued = track(pool.connect());
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS - 1);
    expect(queued.outcome).toBe("pending");

    await vi.advanceTimersByTimeAsync(1);

    expect(queued.outcome).toBe("rejected");
    expect(errorMessage(queued.error)).toBe(
      "timeout exceeded when trying to connect"
    );
    expect(metric("db_pool_acquire_timeout")).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
    expect(metric("db_pool_acquire_wait")).toEqual([
      expect.objectContaining({
        value: DB_POOL_ACQUIRE_TIMEOUT_MS,
        saturated: true,
        unreachable: false,
      }),
    ]);
    expect(warnings.map((warning) => warning.event)).toEqual([
      "db_pool.acquire_timeout",
    ]);
  });

  it("still fails a permit wait at 30s with the saturation literal", async () => {
    const pool = productionChain(2, { retryAuthFailures: true });

    await withDbAcquisitionBudget(async () => {
      await pool.connect();
      const permitWaiter = track(pool.connect());
      await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);

      expect(permitWaiter.outcome).toBe("rejected");
      expect(permitWaiter.settledAfterMs).toBe(DB_POOL_ACQUIRE_TIMEOUT_MS);
      expect(errorMessage(permitWaiter.error)).toBe(
        DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
      );
    }, createDbAcquisitionBudget(1));

    expect(metric("db_pool_acquire_timeout")).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
  });

  it("fails a permit wait at 30s once the pool is reachable again, though a sibling is still acquiring", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });

    await withDbAcquisitionBudget(async () => {
      server.mode = ServerMode.Refuse;
      const retrying = track(pool.connect());
      await vi.advanceTimersByTimeAsync(0);
      server.mode = ServerMode.Up;
      await pool.connect();
      const permitWaiter = track(pool.connect());
      await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);

      expect(retrying.outcome).toBe("pending");
      expect(permitWaiter.outcome).toBe("rejected");
      expect(permitWaiter.settledAfterMs).toBe(DB_POOL_ACQUIRE_TIMEOUT_MS);
      expect(errorMessage(permitWaiter.error)).toBe(
        DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
      );
    }, createDbAcquisitionBudget(2));
  });

  it("after one failed handshake whose retry an idle client served, still fails a saturated pool's queued caller at 30s", async () => {
    const raw = createScriptedPool(server, 2);
    const pool = instrumentPool(
      gateDbAcquisitions(
        retryAcquisitionsWhileUnreachable(raw, { retryAuthFailures: true })
      )
    );
    await markUnreachableThenServeFromIdle(pool);
    expect(isPoolUnreachable(raw)).toBe(true);

    await pool.connect();
    await pool.connect();
    const queued = track(pool.connect());
    await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);

    expect(queued.outcome).toBe("rejected");
    expect(queued.settledAfterMs).toBe(DB_POOL_ACQUIRE_TIMEOUT_MS);
    expect(errorMessage(queued.error)).toBe(DB_POOL_ACQUIRE_TIMEOUT_MESSAGE);
    expect(metric("db_pool_acquire_timeout")).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
  });

  it("still fails a permit wait behind a checked-out client at 30s while a one-off failure has left the pool marked", async () => {
    const raw = createScriptedPool(server, 2);
    const pool = instrumentPool(
      gateDbAcquisitions(
        retryAcquisitionsWhileUnreachable(raw, { retryAuthFailures: true })
      )
    );
    await markUnreachableThenServeFromIdle(pool);
    expect(isPoolUnreachable(raw)).toBe(true);

    await withDbAcquisitionBudget(async () => {
      await pool.connect();
      const permitWaiter = track(pool.connect());
      await vi.advanceTimersByTimeAsync(DB_POOL_ACQUIRE_TIMEOUT_MS);

      expect(permitWaiter.outcome).toBe("rejected");
      expect(permitWaiter.settledAfterMs).toBe(DB_POOL_ACQUIRE_TIMEOUT_MS);
      expect(errorMessage(permitWaiter.error)).toBe(
        DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
      );
    }, createDbAcquisitionBudget(1));
  });

  it("rethrows a failure that is not connect-phase at once, without marking the pool", async () => {
    const raw = createScriptedPool(server, 1);
    raw.connect = () => Promise.reject(new Error("signer unavailable"));
    const pool = instrumentPool(
      gateDbAcquisitions(
        retryAcquisitionsWhileUnreachable(raw, { retryAuthFailures: true })
      )
    );

    const caller = track(pool.connect());
    await vi.advanceTimersByTimeAsync(0);

    expect(caller.outcome).toBe("rejected");
    expect(errorMessage(caller.error)).toBe("signer unavailable");
    expect(reachabilityLines()).toEqual([]);
  });
});

describe("a server at its connection limit (ISS-14713)", () => {
  it("fails a 53300 at once after one handshake, unretried and unmarked, and returns the permit", async () => {
    const pool = productionChain(1, { retryAuthFailures: true });
    server.mode = ServerMode.TooManyConnections;

    await withDbAcquisitionBudget(async () => {
      const caller = track(pool.connect());
      await vi.advanceTimersByTimeAsync(0);

      expect(caller.outcome).toBe("rejected");
      expect(caller.settledAfterMs).toBe(0);
      expect(errorCodeOf(caller.error)).toBe(TOO_MANY_CONNECTIONS);
      expect(server.handshakes).toBe(1);
      expect(isPoolUnreachable(pool)).toBe(false);

      server.mode = ServerMode.Up;
      const next = track(pool.connect().then(releaseBack));
      await vi.advanceTimersByTimeAsync(0);
      expect(next.outcome).toBe("resolved");
    }, createDbAcquisitionBudget(1));

    expect(reachabilityLines()).toEqual([]);
    expect(metric("db_pool_acquire_timeout")).toEqual([]);
    expect(metric("db_pool_acquire_wait")).toEqual([]);
    expect(metric("db_pool_acquire_refused")).toEqual([
      expect.objectContaining({
        value: 0,
        errorCode: TOO_MANY_CONNECTIONS,
        unreachable: false,
        saturated: false,
        permitQueued: false,
      }),
    ]);
  });
});

const TOO_MANY_CONNECTIONS = "53300";

/** Arbitrary, inside the queued caller's 30s: the replacement handshake then outlives its queue timer. */
const SLOT_FREED_AFTER_MS = 10_000;

/** Arbitrary, inside the holder's budget: the waiter's own budget then ends after the holder's. */
const WAITER_ARRIVES_AFTER_MS = 10_000;

/** `getPool`'s wrapping order, over a scripted pool. */
function productionChain(
  max: number,
  options: { retryAuthFailures: boolean }
): pg.Pool {
  return instrumentPool(
    gateDbAcquisitions(
      retryAcquisitionsWhileUnreachable(
        createScriptedPool(server, max),
        options
      )
    )
  );
}

/**
 * One refused handshake, then the retry is served by a client another caller
 * released, so no new connection opens and the pool stays marked unreachable
 * while the server is up. Ends with that one client idle.
 */
async function markUnreachableThenServeFromIdle(pool: pg.Pool): Promise<void> {
  const holder = await pool.connect();
  server.mode = ServerMode.Refuse;
  const blip = pool.connect();
  await vi.advanceTimersByTimeAsync(0);
  holder.release();
  server.mode = ServerMode.Up;
  await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_RETRY_DELAY_MS);
  (await blip).release();
}

/** The server answers again at `ms`. Armed before any caller's timer, so it fires first at a shared instant. */
function recoverAt(ms: number): void {
  setTimeout(() => {
    server.mode = ServerMode.Up;
  }, ms);
}

function releaseBack(client: PoolClient): PoolClient {
  client.release();
  return client;
}

function metric(name: PoolTelemetrySample["metric"]): PoolTelemetrySample[] {
  return samples.filter((sample) => sample.metric === name);
}

function reachabilityLines(): PoolWarning[] {
  return warnings.filter((warning) => warning.event === UNREACHABLE_EVENT);
}

function errorCodeOf(error: unknown): unknown {
  return error instanceof Error ? Reflect.get(error, "code") : undefined;
}
