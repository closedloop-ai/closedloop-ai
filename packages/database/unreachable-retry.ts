import type { Pool, PoolClient } from "pg";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_UNREACHABLE_RETRY_DELAY_MS,
} from "./pool-config";
import {
  acquisitionDeadline,
  handshakesSettled,
  isPoolUnreachable,
  lastConnectFailure,
  markConnected,
  markConnectFailure,
  trackHandshake,
} from "./pool-reachability";
import {
  errorCode,
  isAcquireTimeout,
  reportPoolReachable,
  reportPoolUnreachable,
} from "./pool-telemetry";
import { isTransientConnectionError } from "./scripts/migrate-retry";

/**
 * Retry a pool's connection ACQUISITIONS while it cannot open connections
 * (ISS-10819, the approved A + C remedy).
 *
 * A connect-phase failure marks the pool unreachable (`pool-reachability.ts`)
 * and is retried, as is pg-pool's queue-wait expiry while the pool stays
 * unreachable, until the acquisition's deadline: at most
 * `DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS` after the caller reached the gate,
 * sooner when its caller stops waiting first (`withDb.tx`'s `maxWait`). Then it
 * fails with the last connection error, never the saturation literal. While the
 * pool is reachable nothing here changes: a saturated pool still fails at
 * `DB_POOL_ACQUIRE_TIMEOUT_MS` with that literal.
 *
 * Install it INSIDE `gateDbAcquisitions`, so one permit spans the retries. It
 * wraps only `connect`: a statement is never re-run, because a failure after a
 * client was handed out never reaches it.
 *
 * `retryAuthFailures` is for the IAM branch, where `28000` was the largest
 * failure class in the 2026-12-01 stage failover (456 on api-stage, 449 on
 * api-ecs) and meant the auth proxy was not answering yet (Perrin Upcott's
 * ruling, 2026-12-01). On a password pool `28000` is a wrong password.
 */
export function retryAcquisitionsWhileUnreachable(
  pool: Pool,
  options: { retryAuthFailures: boolean }
): Pool {
  const target = pool as RetryingPool;
  if (target[RETRY_INSTALLED]) {
    return pool;
  }
  target[RETRY_INSTALLED] = true;

  trackHandshakes(pool, options.retryAuthFailures);
  const connect = pool.connect.bind(pool) as () => Promise<PoolClient>;
  // pg-pool emits `connect` only for a NEW connection, never for an idle one
  // handed out again, so this is the "server answered" signal.
  pool.on("connect", () => {
    const unreachableMs = markConnected(pool);
    if (unreachableMs !== null) {
      reportPoolReachable(pool, unreachableMs);
    }
  });

  (target as { connect: unknown }).connect = (
    cb?: ConnectCallback
  ): unknown => {
    const acquired = acquire(pool, connect, options.retryAuthFailures);
    if (typeof cb !== "function") {
      return acquired;
    }
    acquired.then(
      (client) => cb(undefined, client, client.release),
      (err: unknown) => cb(err, undefined, noopDone)
    );
    return;
  };
  return pool;
}

type ConnectCallback = (
  err: unknown,
  client: PoolClient | undefined,
  done: PoolClient["release"]
) => void;

const RETRY_INSTALLED = Symbol.for(
  "closedloop.database.unreachableRetryInstalled"
);

type RetryingPool = Pool & { [RETRY_INSTALLED]?: true };

/** SQLSTATE `invalid_authorization_specification`: RDS IAM auth's `PAM authentication failed`. */
const INVALID_AUTHORIZATION = "28000";

/** Node's DNS lookup failure; `isTransientConnectionError` does not list it. */
const HOST_NOT_FOUND = "ENOTFOUND";

const BUDGET_SPENT = Symbol("unreachable acquisition budget spent");

async function acquire(
  pool: Pool,
  connect: () => Promise<PoolClient>,
  retryAuthFailures: boolean
): Promise<PoolClient> {
  const deadline = acquisitionDeadline();
  let ownFailure: unknown;
  let attempt = firstAttempt(pool, connect, deadline);
  for (;;) {
    let client: PoolClient | typeof BUDGET_SPENT;
    try {
      client = await attempt;
    } catch (err) {
      ownFailure = await retryableFailure(
        pool,
        err,
        retryAuthFailures,
        ownFailure,
        deadline
      );
      const pause = Math.min(retryPauseMs(), deadline - Date.now());
      if (pause > 0) {
        await delay(pause);
      }
      if (Date.now() >= deadline) {
        throw failureAtDeadline(pool, ownFailure);
      }
      attempt = settleBy(connect(), deadline);
      continue;
    }
    if (client === BUDGET_SPENT) {
      throw failureAtDeadline(pool, ownFailure);
    }
    return client;
  }
}

/**
 * Today's acquisition while the pool is reachable, bounded by pg-pool's own
 * 30s. While it is unreachable the deadline bounds it too, because a permit
 * wait or the caller's own wait may already have spent the budget.
 */
function firstAttempt(
  pool: Pool,
  connect: () => Promise<PoolClient>,
  deadline: number
): Promise<PoolClient | typeof BUDGET_SPENT> {
  if (!isPoolUnreachable(pool)) {
    return connect();
  }
  if (Date.now() >= deadline) {
    return Promise.resolve(BUDGET_SPENT);
  }
  return settleBy(connect(), deadline);
}

/**
 * Rethrows `err` unless it is retryable; otherwise returns the caller's latest
 * own connection failure. A connect-phase failure marks the pool unreachable;
 * pg-pool's queue-wait expiry is retried only while it already is, which keeps
 * a reachable, saturated pool on today's 30s failure.
 */
async function retryableFailure(
  pool: Pool,
  err: unknown,
  retryAuthFailures: boolean,
  ownFailure: unknown,
  deadline: number
): Promise<unknown> {
  if (isConnectPhaseFailure(err, retryAuthFailures)) {
    noteConnectFailure(pool, err);
    return err;
  }
  if (
    isAcquireTimeout(err) &&
    (await unreachableOnceHandshakesSettle(pool, deadline))
  ) {
    return ownFailure;
  }
  throw err;
}

/**
 * pg-pool's queue timer can expire in the same timers phase as the 30s
 * handshake timer of the connection it queued behind, and that handshake's
 * failure only arrives on the socket's close callback, a later phase (PR
 * #10312 review, real pg 8.20.0 over TCP). So an expiry on a pool not yet
 * marked waits for the handshakes in flight before calling it saturation.
 */
async function unreachableOnceHandshakesSettle(
  pool: Pool,
  deadline: number
): Promise<boolean> {
  const settling = isPoolUnreachable(pool)
    ? undefined
    : handshakesSettled(pool);
  if (settling) {
    await settleWithin(settling, deadline);
  }
  return isPoolUnreachable(pool);
}

function noteConnectFailure(pool: Pool, err: unknown): void {
  if (markConnectFailure(pool, err)) {
    reportPoolUnreachable(pool, err);
  }
}

function isConnectPhaseFailure(
  err: unknown,
  retryAuthFailures: boolean
): boolean {
  if (isTransientConnectionError(err)) {
    return true;
  }
  const code = errorCode(err);
  return (
    code === HOST_NOT_FOUND ||
    (retryAuthFailures && code === INVALID_AUTHORIZATION)
  );
}

/**
 * The caller's own last connection error, else the pool's. Only a pool that
 * recovered while this caller was still queued has neither, and a reachable
 * pool's queue wait failing is saturation, so it gets the saturation literal.
 */
function failureAtDeadline(pool: Pool, ownFailure: unknown): unknown {
  return (
    ownFailure ??
    lastConnectFailure(pool) ??
    new Error(DB_POOL_ACQUIRE_TIMEOUT_MESSAGE)
  );
}

/**
 * A retry may itself wait up to pg-pool's 30s, which could carry it past the
 * deadline. Settle at the deadline instead, and hand a client that arrives
 * later straight back to the pool.
 */
function settleBy(
  attempt: Promise<PoolClient>,
  deadline: number
): Promise<PoolClient | typeof BUDGET_SPENT> {
  return new Promise((resolve, reject) => {
    let spent = false;
    const timer = setTimeout(() => {
      spent = true;
      resolve(BUDGET_SPENT);
    }, deadline - Date.now());
    attempt.then(
      (client) => {
        clearTimeout(timer);
        if (spent) {
          client.release();
          return;
        }
        resolve(client);
      },
      (err: unknown) => {
        clearTimeout(timer);
        if (!spent) {
          reject(err);
        }
      }
    );
  });
}

/**
 * Sees every new connection's handshake, so `pool-reachability` knows which are
 * still in flight and the pool is marked unreachable by the first failure,
 * including one whose queued caller pg-pool had already timed out and so never
 * hears of it (`pg-pool@3.13.0` `newClient`). Callers still record the failure
 * they saw, so this only enters the state; it does not replace `lastFailure`.
 */
function trackHandshakes(pool: Pool, retryAuthFailures: boolean): void {
  const target = pool as PoolWithClientClass;
  const Base = target.Client;
  target.Client = class extends Base {
    connect(callback: HandshakeCallback): void {
      const settle = trackHandshake(pool);
      super.connect((...result: unknown[]) => {
        const [err] = result;
        if (
          err instanceof Error &&
          !isPoolUnreachable(pool) &&
          isConnectPhaseFailure(err, retryAuthFailures)
        ) {
          noteConnectFailure(pool, err);
        }
        settle();
        callback(...result);
      });
    }
  };
}

type HandshakeCallback = (...result: unknown[]) => void;

/** pg-pool constructs every client from `pool.Client` (`pg-pool@3.13.0` `newClient`). */
type PoolWithClientClass = Pool & {
  Client: new (
    options: unknown
  ) => { connect(callback: HandshakeCallback): void };
};

/**
 * A pause drawn uniformly from [0, 2 x DB_POOL_UNREACHABLE_RETRY_DELAY_MS), so
 * its mean stays that measured median while callers and instances stop
 * retrying on the same beat (PR #10312 review).
 */
function retryPauseMs(): number {
  return Math.floor(Math.random() * 2 * DB_POOL_UNREACHABLE_RETRY_DELAY_MS);
}

function settleWithin(
  settling: Promise<void>,
  deadline: number
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, deadline - Date.now());
    settling.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function noopDone(): void {
  // pg's `done` is never meaningful when the acquisition itself failed.
}
