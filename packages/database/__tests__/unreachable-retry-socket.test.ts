import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../acquisition-budget";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_ACQUIRE_TIMEOUT_MS,
} from "../pool-config";
import { isPoolUnreachable } from "../pool-reachability";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  type PoolTelemetrySample,
  setPoolTelemetrySink,
  setPoolWarningWriter,
} from "../pool-telemetry";
import { retryAcquisitionsWhileUnreachable } from "../unreachable-retry";
import {
  type BlackholePostgres,
  startBlackholePostgres,
} from "./support/blackhole-postgres";
import { errorMessage, track } from "./support/track-settlement";

/**
 * ISS-10819, PR #10312 review: a real pg 8.20.0 pool over TCP to a server that
 * accepts and never answers. pg-pool's 30s handshake timer only destroys the
 * socket; the handshake's failure arrives on the socket's close callback, after
 * every other 30s timer due at that instant has run. A caller queued in the
 * same tick, in pg-pool's queue or for a permit, must still not be failed as
 * saturated. `setTimeout` and `Date` are faked; socket I/O is real.
 */

let server: BlackholePostgres;
let raw: pg.Pool;
let samples: PoolTelemetrySample[];

beforeEach(async () => {
  __resetPoolTelemetryForTests();
  samples = [];
  setPoolTelemetrySink((sample) => samples.push(sample));
  setPoolWarningWriter(() => undefined);
  server = await startBlackholePostgres();
  server.blackhole();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  raw = new pg.Pool({
    host: "127.0.0.1",
    port: server.port,
    user: "app",
    database: "app",
    max: 1,
    connectionTimeoutMillis: DB_POOL_ACQUIRE_TIMEOUT_MS,
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await server.close();
  __resetPoolTelemetryForTests();
});

describe("a same-tick fan-out against a server that never answers", () => {
  it("fails neither the queued caller nor the permit waiter as saturated when the handshake times out at the same instant", async () => {
    const pool = instrumentPool(
      gateDbAcquisitions(
        retryAcquisitionsWhileUnreachable(raw, { retryAuthFailures: true })
      )
    );

    await withDbAcquisitionBudget(async () => {
      track(pool.connect());
      const queued = track(pool.connect());
      const permitWaiter = track(pool.connect());
      await realTurnsUntil(() => server.openSockets() === 1);

      // One synchronous advance runs every timer due at 30s back to back with
      // no I/O between them, as one timers phase does.
      vi.advanceTimersByTime(DB_POOL_ACQUIRE_TIMEOUT_MS);
      await realTurnsUntil(() => isPoolUnreachable(raw));
      await realTurn();

      expect(errorMessage(queued.error)).not.toBe(
        DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
      );
      expect(errorMessage(permitWaiter.error)).not.toBe(
        DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
      );
      expect(queued.outcome).toBe("pending");
      expect(permitWaiter.outcome).toBe("pending");
      expect(
        samples.filter((sample) => sample.metric === "db_pool_acquire_timeout")
      ).toEqual([]);
    }, createDbAcquisitionBudget(2));
  });
});

/** The most real event-loop turns a socket event gets before the case fails. */
const MAX_TURNS = 2000;

async function realTurnsUntil(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    if (done()) {
      return;
    }
    await realTurn();
  }
  throw new Error("socket event did not arrive");
}

/** One real event-loop turn: socket callbacks run, faked timers do not. */
function realTurn(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}
