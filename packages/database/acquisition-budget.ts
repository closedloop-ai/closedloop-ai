import type { Pool, PoolClient } from "pg";
import {
  DB_ACQUISITION_BUDGET_MAX,
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_ACQUIRE_TIMEOUT_MS,
} from "./pool-config";
import {
  acquisitionDeadline,
  handshakesSettled,
  isPoolUnreachable,
  lastConnectFailure,
  unreachableWaitLeftMs,
  withAcquisitionDeadline,
} from "./pool-reachability";
import { resolveServerGlobalAsyncLocalStorage } from "./server-global-slot";

/**
 * A per-scope ceiling on concurrent pg **connection acquisitions** (ISS-8431).
 *
 * ## Why a second bound exists when `db-fanout` already bounds concurrency
 *
 * `apps/api/lib/db-fanout.ts` bounds concurrent ORM **calls**. Since the Prisma 7
 * driver-adapter/query-compiler migration those are no longer the same unit: on a
 * NON-transactional read, Prisma runs every included relation as a parallel child
 * query, and outside a transaction each child takes its own pooled connection in
 * the same tick. One `findMany` with ten `include`s measures 11 concurrent
 * acquisitions against a pool of 10 — so a bound expressed in calls admits
 * `calls x relationEdges` connections and cannot describe the resource at all.
 *
 * This module bounds the resource directly. The gate sits on `pool.connect`, so
 * it counts what the pool actually hands out regardless of how wide the include
 * tree that asked for it was.
 *
 * ## Why AsyncLocalStorage
 *
 * The budget has to be scoped to one logical unit of work, not to the process —
 * a process-wide semaphore is just a smaller pool and buys nothing. Nothing in
 * Prisma's adapter surface carries a per-request token, but the async context
 * does survive the whole path: measured on `@prisma/client@7.8.0`, a store
 * entered around an awaited query is visible in the client extension layer, in
 * `PrismaPgAdapter.queryRaw`, and in every one of the fan-out children's
 * `pool.connect` calls.
 *
 * **The await must happen inside the scope.** A Prisma query is a lazy
 * `PrismaPromise` that starts no work until it is awaited, so
 * `storage.run(budget, () => db.x.findMany())` returns the promise and leaves the
 * scope before the query begins — the store is then invisible and the gate
 * silently does nothing. Every entry point here awaits inside the scope for that
 * reason.
 *
 * ## The one shape that can starve a budget
 *
 * A budget starves only on hold-and-wait: a caller that acquires more
 * connections than its limit at once and releases none until all of them have
 * arrived. Nothing here does that. `pool.query` — which is every Prisma child
 * query on a non-transactional read — acquires, runs and releases one connection
 * on its own, so gating merely serializes the children. The only
 * holder-across-await is an interactive transaction, and it pins exactly ONE
 * connection for its whole life and runs every query inside it on that pinned
 * client; reads nested inside it reach it through `withDb`, which joins the
 * ambient transaction rather than touching the pool.
 *
 * **That join holds per module copy, not process-wide.** `index.ts`'s `als` is
 * still a module-local `new AsyncLocalStorage()` — the exact shape
 * `budgetStorage` below had to move off, and
 * `__tests__/cross-bundle-registration.test.ts` measures that split in real
 * Turbopack output. A `withDb.tx` opened through one copy and a nested `withDb`
 * resolving through another would miss the transaction, go to the pool, and take
 * a SECOND permit while the transaction still holds one: hold-and-wait, with no
 * slack in the desktop component sync (`apps/api/app/desktop/components/sync/service.ts`),
 * whose recorded path opens a `withDb.tx` per component under one
 * `mapWithDbConcurrency` and so runs up to `DB_ACQUISITION_BUDGET_MAX`
 * concurrent transactions against a budget of exactly that. Pre-existing rather than introduced here and not observed
 * firing, but the guarantee above is copy-scoped, not absolute, and the timeout
 * below is what bounds it.
 *
 * Budgets are per-scope and never shared between concurrent requests, so two
 * request scopes cannot wait on each other — but **detached work inherits its
 * creator's budget**. A promise handed to `waitUntil` keeps the async context
 * it was created in, so the reanchor drain that `scheduleReanchorDrain`
 * (`apps/api/app/comments/service/document-anchors/reanchor-drain.ts`) detaches
 * after a comment write still holds the budget object of the request that
 * created it. Nothing hangs today, because each of those queries
 * releases per query — but a budget's lifetime is its creator's async context,
 * not its creator's request.
 *
 * That is a property of today's callers, not a guarantee, so a permit wait is
 * bounded by `DB_POOL_ACQUIRE_TIMEOUT_MS` and fails with the exact message
 * `pool-telemetry` classifies as `db_pool_acquire_timeout`. A future hold-and-wait
 * caller gets a monitored failure in bounded time instead of a hang — the
 * timeout is load-bearing, not belt-and-braces, and `acquisition-budget.test.ts`
 * pins it. While the pool is unreachable the bound is the caller's acquisition
 * deadline instead, at most `DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS` after it
 * arrived, shared with its retries (ISS-10819, `waitForPermit`).
 */

export type DbAcquisitionBudget = {
  readonly limit: number;
  inUse: number;
  /** Permit holders whose connection has not arrived yet (ISS-10819). */
  acquiring: number;
  readonly waiters: BudgetWaiter[];
};

export function createDbAcquisitionBudget(
  limit: number = DB_ACQUISITION_BUDGET_MAX
): DbAcquisitionBudget {
  return {
    limit: clampBudgetLimit(limit),
    inUse: 0,
    acquiring: 0,
    waiters: [],
  };
}

export async function withDbAcquisitionBudget<T>(
  fn: () => Promise<T>,
  budget?: DbAcquisitionBudget
): Promise<T> {
  const ambient = budgetStorage.getStore();
  if (ambient) {
    return await fn();
  }
  return await budgetStorage.run(
    budget ?? createDbAcquisitionBudget(),
    async () => await fn()
  );
}

export function gateDbAcquisitions(pool: Pool): Pool {
  const target = pool as GatedPool;
  if (target[ACQUISITION_GATED]) {
    return pool;
  }
  target[ACQUISITION_GATED] = true;

  const connect = pool.connect.bind(pool) as (
    cb?: PoolConnectCallback
  ) => unknown;
  const outstanding = new WeakMap<PoolClient, PermitRelease>();

  pool.on("remove", (client) => {
    outstanding.get(client as PoolClient)?.();
  });

  const gated = (cb?: PoolConnectCallback): unknown => {
    const budget = budgetStorage.getStore();
    if (!budget) {
      return connect(cb);
    }
    if (typeof cb === "function") {
      gateCallbackConnect(pool, budget, connect, outstanding, cb);
      return;
    }
    return gatePromiseConnect(pool, budget, connect, outstanding);
  };

  (target as { connect: unknown }).connect = gated;
  return pool;
}

type PermitRelease = () => void;

type BudgetWaiter = {
  grant: () => void;
  timer: ReturnType<typeof setTimeout>;
};

type PoolConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: unknown) => void
) => void;

const ACQUISITION_GATED = Symbol.for("closedloop.database.acquisitionGated");

type GatedPool = Pool & { [ACQUISITION_GATED]?: true };

const budgetStorage = resolveServerGlobalAsyncLocalStorage<DbAcquisitionBudget>(
  "closedloop.database.acquisitionBudgetStorage"
);

function clampBudgetLimit(limit: number): number {
  if (!Number.isFinite(limit)) {
    return DB_ACQUISITION_BUDGET_MAX;
  }
  return Math.max(1, Math.floor(limit));
}

/** Taken synchronously, so a free-permit acquisition reaches the pool in the same tick. */
function takeFreePermit(
  budget: DbAcquisitionBudget
): PermitRelease | undefined {
  if (!hasFreePermit(budget)) {
    return;
  }
  budget.inUse += 1;
  return makePermitRelease(budget);
}

function waitForPermit(
  pool: Pool,
  budget: DbAcquisitionBudget,
  deadline: number
): Promise<PermitRelease> {
  return new Promise<PermitRelease>((resolve, reject) => {
    // ISS-10819: while the pool is unreachable, a sibling still acquiring keeps
    // its permit until its own deadline, so the permit wait runs to the
    // caller's deadline, and when it passes the caller fails with the pool's
    // connection error, not the saturation literal the pool-acquire monitor
    // reads. Permits held by checked-out clients are saturation and still fail
    // at 30s with that literal, however the latch reads.
    const expire = () => {
      const siblingAcquiring = budget.acquiring > 0;
      // A sibling's handshake can time out at this same instant and report its
      // failure only on a later loop phase, so decide once it has settled.
      const settling =
        siblingAcquiring && !isPoolUnreachable(pool)
          ? handshakesSettled(pool)
          : undefined;
      if (settling) {
        settling.then(() => {
          if (budget.waiters.includes(waiter)) {
            expire();
          }
        });
        return;
      }
      const extendMs = siblingAcquiring
        ? unreachableWaitLeftMs(pool, deadline)
        : 0;
      if (extendMs > 0) {
        waiter.timer = setTimeout(expire, extendMs);
        unrefTimer(waiter.timer);
        return;
      }
      const index = budget.waiters.indexOf(waiter);
      if (index >= 0) {
        budget.waiters.splice(index, 1);
      }
      const connectionFailure = siblingAcquiring
        ? lastConnectFailure(pool)
        : undefined;
      reject(connectionFailure ?? new Error(DB_POOL_ACQUIRE_TIMEOUT_MESSAGE));
    };
    const waiter: BudgetWaiter = {
      timer: setTimeout(expire, DB_POOL_ACQUIRE_TIMEOUT_MS),
      grant: () => {
        budget.inUse += 1;
        resolve(makePermitRelease(budget));
      },
    };
    unrefTimer(waiter.timer);
    budget.waiters.push(waiter);
  });
}

function makePermitRelease(budget: DbAcquisitionBudget): PermitRelease {
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    budget.inUse -= 1;
    const next = budget.waiters.shift();
    if (next) {
      clearTimeout(next.timer);
      next.grant();
    }
  };
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && typeof timer.unref === "function") {
    timer.unref();
  }
}

function bindPermitToClient(
  outstanding: WeakMap<PoolClient, PermitRelease>,
  client: PoolClient,
  release: PermitRelease
): PermitRelease {
  const finish = () => {
    outstanding.delete(client);
    release();
  };
  outstanding.set(client, finish);
  const clientRelease = client.release.bind(client) as (
    ...args: unknown[]
  ) => unknown;
  (client as { release: unknown }).release = (...args: unknown[]) => {
    finish();
    return clientRelease(...args);
  };
  return finish;
}

function gateCallbackConnect(
  pool: Pool,
  budget: DbAcquisitionBudget,
  connect: (cb?: PoolConnectCallback) => unknown,
  outstanding: WeakMap<PoolClient, PermitRelease>,
  cb: PoolConnectCallback
): void {
  const connectWithPermit = (release: PermitRelease) => {
    budget.acquiring += 1;
    connect((err, client, done) => {
      budget.acquiring -= 1;
      if (!client) {
        release();
        cb(err, client, done);
        return;
      }
      const finish = bindPermitToClient(outstanding, client, release);

      cb(err, client, (releaseArg?: unknown) => {
        finish();
        done(releaseArg);
      });
    });
  };
  const deadline = acquisitionDeadline();
  const connectWithinDeadline = (release: PermitRelease) => {
    withAcquisitionDeadline(deadline, () => connectWithPermit(release));
  };
  const free = takeFreePermit(budget);
  if (free) {
    connectWithinDeadline(free);
    return;
  }
  waitForPermit(pool, budget, deadline).then(
    connectWithinDeadline,
    (err: unknown) => {
      cb(err as Error, undefined, noopDone);
    }
  );
}

async function gatePromiseConnect(
  pool: Pool,
  budget: DbAcquisitionBudget,
  connect: (cb?: PoolConnectCallback) => unknown,
  outstanding: WeakMap<PoolClient, PermitRelease>
): Promise<PoolClient> {
  const deadline = acquisitionDeadline();
  const release =
    takeFreePermit(budget) ?? (await waitForPermit(pool, budget, deadline));
  budget.acquiring += 1;
  try {
    const client = (await withAcquisitionDeadline(deadline, () =>
      connect()
    )) as PoolClient;
    bindPermitToClient(outstanding, client, release);
    return client;
  } catch (err) {
    release();
    throw err;
  } finally {
    budget.acquiring -= 1;
  }
}

function noopDone(): void {}

/**
 * Whether an acquisition on `pool` starting NOW waits for a permit before it
 * can reach the pool (ISS-10293).
 *
 * `pool-telemetry` asks at acquire entry to label the wait. `instrumentPool`
 * wraps this gate and calls it synchronously, so this is the same instant, and
 * the same predicate, on which `takeFreePermit` decides. `false` outside a
 * budget scope and on a pool this gate was never installed on: neither has a
 * permit to wait for.
 */
export function willQueueForPermit(pool: Pool): boolean {
  if (!(pool as GatedPool)[ACQUISITION_GATED]) {
    return false;
  }
  const budget = budgetStorage.getStore();
  return budget !== undefined && !hasFreePermit(budget);
}

function hasFreePermit(budget: DbAcquisitionBudget): boolean {
  return budget.inUse < budget.limit;
}
