import type { Pool } from "pg";
import { DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS } from "./pool-config";
import { resolveServerGlobalAsyncLocalStorage } from "./server-global-slot";

/**
 * Whether a pool can open connections at all (ISS-10819).
 *
 * A failover and a saturated pool both make callers wait, and today both fail
 * at `DB_POOL_ACQUIRE_TIMEOUT_MS` with the same literal. They need different
 * budgets: a failover outlasts 30s (46.5s with no 200 in the 2026-12-01 stage
 * failover), while saturation must keep failing at 30s for the monitor that
 * reads it. pg-pool cannot tell them apart: it counts in-progress connects in
 * `totalCount`, so its pool looks full in both. What differs is whether NEW
 * connections are failing, so that is the latch: set by a connect-phase failure,
 * cleared by the next successful new connection.
 *
 * Stored on the pool object under a registered symbol, not in a module-local
 * map, because the pool is shared through `globalThis` by every bundled copy of
 * this package (ISS-6942) while each copy has its own module scope.
 */
type Reachability = {
  /** Epoch ms the pool entered the unreachable state; `null` while reachable. */
  unreachableSince: number | null;
  /** The connect-phase failure seen most recently while unreachable. */
  lastFailure: unknown;
  /** Incremented on every entry, so a wait can tell it overlapped an episode that has already ended. */
  episodes: number;
  /** One promise per new connection still in its handshake, resolved when it settles. */
  handshakes: Set<Promise<void>>;
};

/**
 * Records a connect-phase failure. Returns `true` when it moved the pool into
 * the unreachable state.
 */
export function markConnectFailure(pool: Pool, failure: unknown): boolean {
  const state = stateOf(pool);
  state.lastFailure = failure;
  if (state.unreachableSince !== null) {
    return false;
  }
  state.unreachableSince = Date.now();
  state.episodes += 1;
  return true;
}

/**
 * Records a successful new connection. Returns how long the pool had been
 * unreachable, or `null` when it was not.
 */
export function markConnected(pool: Pool): number | null {
  const state = stateOf(pool);
  if (state.unreachableSince === null) {
    return null;
  }
  const unreachableMs = Date.now() - state.unreachableSince;
  state.unreachableSince = null;
  state.lastFailure = undefined;
  return unreachableMs;
}

export function isPoolUnreachable(pool: Pool): boolean {
  return stateOf(pool).unreachableSince !== null;
}

/** The failure an acquisition reports when the budget ends with nothing of its own to report. */
export function lastConnectFailure(pool: Pool): unknown {
  return stateOf(pool).lastFailure;
}

export function unreachableEpisodes(pool: Pool): number {
  return stateOf(pool).episodes;
}

/**
 * How much longer a wait may continue because the pool is unreachable: 0 while
 * it is reachable, or once the acquisition's `deadline` has passed.
 */
export function unreachableWaitLeftMs(pool: Pool, deadline: number): number {
  if (!isPoolUnreachable(pool)) {
    return 0;
  }
  return Math.max(0, deadline - Date.now());
}

/**
 * Registers a new connection's handshake; call the returned function when it
 * settles. A handshake timed out by pg-pool reports its failure on the socket's
 * close callback, a later event-loop phase than the 30s timers that expire with
 * it, so a waiter deciding "saturated or unreachable?" at that instant has to
 * wait for the handshakes still in flight (PR #10312 review).
 */
export function trackHandshake(pool: Pool): () => void {
  const { handshakes } = stateOf(pool);
  let settle: () => void = noop;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  handshakes.add(settled);
  return () => {
    handshakes.delete(settled);
    settle();
  };
}

/** Resolves once every handshake in flight now has settled; `undefined` when none is. */
export function handshakesSettled(pool: Pool): Promise<void> | undefined {
  const { handshakes } = stateOf(pool);
  if (handshakes.size === 0) {
    return;
  }
  return Promise.all(handshakes).then(noop);
}

/**
 * Runs `fn` so an acquisition it makes stops retrying `waitMs` after it starts,
 * if that comes before the unreachable budget. For `withDb.tx`, whose caller
 * Prisma stops waiting at `maxWait`: it arms that abort timer and calls
 * `pool.connect` in the same tick (`@prisma/client@7.10.1` TransactionManager
 * `startTransaction`), so this deadline is never earlier than Prisma's and
 * P2028 still reaches the caller first.
 */
export function withAcquisitionWait<T>(waitMs: number, fn: () => T): T {
  return limitStorage.run({ waitMs }, fn);
}

/**
 * Runs `fn` with `deadline` (epoch ms) as the latest instant an acquisition it
 * makes may still be retrying. The gate opens one when a caller arrives, so its
 * permit wait and its retries share one budget.
 */
export function withAcquisitionDeadline<T>(deadline: number, fn: () => T): T {
  return limitStorage.run({ deadline }, fn);
}

/** Runs `fn` outside any acquisition limit, for work the limit's owner hands on. */
export function withoutAcquisitionLimit<T>(fn: () => T): T {
  return limitStorage.exit(fn);
}

/** The deadline for an acquisition starting now: the ambient limit, capped at the unreachable budget. */
export function acquisitionDeadline(): number {
  const now = Date.now();
  const limit = limitStorage.getStore();
  return Math.min(
    now + DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
    now + (limit?.waitMs ?? DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS),
    limit?.deadline ?? Number.POSITIVE_INFINITY
  );
}

type AcquisitionLimit = { waitMs?: number; deadline?: number };

/**
 * Process-wide, not module-wide: `withDb.tx` and the gate can resolve through
 * different bundled copies of this package (ISS-6942).
 */
const limitStorage = resolveServerGlobalAsyncLocalStorage<AcquisitionLimit>(
  "closedloop.database.acquisitionLimit"
);

const REACHABILITY = Symbol.for("closedloop.database.poolReachability");

type PoolWithReachability = Pool & { [REACHABILITY]?: Reachability };

function stateOf(pool: Pool): Reachability {
  const target = pool as PoolWithReachability;
  target[REACHABILITY] ??= {
    unreachableSince: null,
    lastFailure: undefined,
    episodes: 0,
    handshakes: new Set(),
  };
  return target[REACHABILITY];
}

function noop(): void {
  // A settled handshake carries no value.
}
