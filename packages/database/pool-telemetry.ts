import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { willQueueForPermit } from "./acquisition-budget";
import {
  DB_POOL_ACQUIRE_TIMEOUT_MESSAGE,
  DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
} from "./pool-config";
import { isPoolUnreachable, unreachableEpisodes } from "./pool-reachability";
import { createServerGlobalSlot } from "./server-global-slot";

/**
 * Connection-pool telemetry for the runtime pg pool (FEA-3300).
 *
 * ## Why the emitter is injected rather than imported
 *
 * This package deliberately has no `@repo/observability` dependency, so the
 * emitter is injected: `apps/api` calls
 * `setPoolTelemetrySink()` from its `register()` hook, and any consumer that
 * never registers a sink simply emits nothing (and says so once — see
 * `warnSinkMissingOnce`).
 *
 * ## Why contention is measured, not sampled
 *
 * The failure this exists to catch is triggered by *simultaneity*, not volume:
 * one request fanning out N concurrent queries against a pool of `max` starves
 * every other caller for as long as it holds the connections. A periodic gauge
 * is a low-frequency instrument aimed at a high-frequency event and can miss a
 * multi-second saturation entirely. So `db_pool_acquire_wait` times *every*
 * acquisition and emits only once the measured wait crosses a threshold: a warm
 * pool hit is sub-millisecond and emits nothing, while every contended
 * acquisition is recorded.
 *
 * ## Why every warning line carries both `status` and `level`
 *
 * By default these lines are JSON on stderr. `status` is Datadog's reserved
 * severity attribute and `level` is not, so a line carrying only `level` is
 * indexed at whatever severity per-service level remapping happens to assign.
 * Both are stamped at the source instead (ISS-6341) — the same fix the shared
 * logger applies, which this package still cannot import, per the above.
 *
 * ## Why the warning writer is injectable too (ISS-5853)
 *
 * stderr reaches Datadog only where the platform ships it. On Vercel that was
 * the log drain, until ISS-12796 deleted it on 2026-10-21; on ECS it is
 * CloudWatch alone, so `apps/mcp`'s warnings never
 * arrived: over 15d to 2026-09-22 its `db_pool_telemetry.sink_missing` line
 * appeared 25 times in CloudWatch and 0 times in Datadog. A consumer whose
 * logger ships to Datadog registers it with `setPoolWarningWriter()`; one that
 * registers nothing keeps the stderr line, which is `apps/api`'s path.
 */

export type PoolTelemetryMetric =
  | "db_pool_acquire_wait"
  | "db_pool_acquire_refused"
  | "db_pool_acquire_timeout"
  | "db_pool_checkout_duration"
  | "db_pool_wait_queue_depth"
  | "db_pool_in_use"
  | "db_pool_idle"
  | "db_pool_total";

type PoolCounters = {
  poolMax: number;

  waitingCount: number;

  inUse: number;
  idle: number;
  total: number;
};

type PoolAcquireWaitSample = PoolCounters & {
  metric: "db_pool_acquire_wait";

  value: number;
  count?: never;

  saturated: boolean;

  permitQueued: boolean;
  /**
   * The pool was unreachable (`pool-reachability.ts`) at some point between the
   * caller's arrival and the settle: new connections were failing, so the wait
   * is a failover rather than contention, and it may run to
   * `DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS` instead of failing at
   * `DB_POOL_ACQUIRE_TIMEOUT_MS` (ISS-10819).
   */
  unreachable: boolean;
  errorCode?: never;
};

type PoolAcquireRefusedSample = Omit<
  PoolAcquireWaitSample,
  "metric" | "errorCode"
> & {
  metric: "db_pool_acquire_refused";
  errorCode?: string;
};

type PoolStateSample = PoolCounters & {
  metric: Exclude<
    PoolTelemetryMetric,
    "db_pool_acquire_wait" | "db_pool_acquire_refused"
  >;

  value?: number;

  count?: number;
  saturated?: never;
  permitQueued?: never;
  unreachable?: never;
  errorCode?: never;
};

export type PoolTelemetrySample =
  | PoolAcquireWaitSample
  | PoolAcquireRefusedSample
  | PoolStateSample;

export type PoolTelemetrySink = (sample: PoolTelemetrySample) => void;

/** What a wait was: `saturated` and `permitQueued` at arrival, `unreachable` over the whole wait. */
type WaitLabels = Pick<
  PoolAcquireWaitSample,
  "saturated" | "permitQueued" | "unreachable"
>;

type SampleBody<T = PoolTelemetrySample> = T extends PoolTelemetrySample
  ? Omit<T, keyof PoolCounters>
  : never;

const ACQUIRE_WAIT_THRESHOLD_MS = 10;

const SLOW_ACQUIRE_MS = 1000;

const ACQUIRE_WAIT_THROTTLE_MS = 1000;

const SLOW_CHECKOUT_MS = 1000;

const ACQUIRE_TIMEOUT_WARN_WINDOW_MS = 10_000;

const SAMPLE_INTERVAL_MS = 10_000;

const INSTRUMENTED = Symbol.for(
  "closedloop.database.poolTelemetryInstrumented"
);

type ConnectCallback = (
  err: Error,
  client: PoolClient,
  done: () => void
) => void;
type InstrumentablePool = Pool & { [INSTRUMENTED]?: true };

const sinkSlot = createServerGlobalSlot<PoolTelemetrySink>(
  "closedloop.database.poolTelemetrySink"
);

const warningWriterSlot = createServerGlobalSlot<PoolWarningWriter>(
  "closedloop.database.poolWarningWriter"
);

let warnedSinkMissing = false;
let warnedSinkThrew = false;
let lastGaugeSampleAt = 0;
let lastAcquireWaitAt = 0;
let lastCheckoutEmitAt = 0;
let lastAcquireTimeoutWarnAt = 0;
let suppressedAcquireTimeouts = 0;

const checkoutStartedAt = new WeakMap<PoolClient, number>();

export function setPoolTelemetrySink(next: PoolTelemetrySink | null): void {
  sinkSlot.set(next);
}

export function setPoolWarningWriter(next: PoolWarningWriter | null): void {
  warningWriterSlot.set(next);
}

export function __resetPoolTelemetryForTests(): void {
  sinkSlot.set(null);
  warningWriterSlot.set(null);
  warnedSinkMissing = false;
  warnedSinkThrew = false;
  lastGaugeSampleAt = 0;
  lastAcquireWaitAt = 0;
  lastCheckoutEmitAt = 0;
  lastAcquireTimeoutWarnAt = 0;
  suppressedAcquireTimeouts = 0;
}

export function instrumentPool(pool: Pool): Pool {
  const target = pool as InstrumentablePool;
  if (target[INSTRUMENTED]) {
    return pool;
  }
  target[INSTRUMENTED] = true;

  pool.on("acquire", (client) => {
    checkoutStartedAt.set(client, Date.now());
  });

  pool.on("release", (_err, client) => finishCheckout(pool, client));
  pool.on("remove", (client) => finishCheckout(pool, client));

  wrapConnect(pool, target);
  return pool;
}

function wrapConnect(pool: Pool, target: InstrumentablePool): void {
  const original = pool.connect.bind(pool) as (cb?: ConnectCallback) => unknown;

  const instrumented = (cb?: ConnectCallback): unknown => {
    const startedAt = Date.now();

    const entry = readCounters(pool);

    const saturated = wasPoolSaturated(entry);
    const permitQueued = willQueueForPermit(pool);
    // Unlike the two above, read again at settle: a failover usually starts
    // after the caller arrived and ends before its acquisition resolves.
    const reachability = readReachability(pool);
    const labelsAtSettle = (): WaitLabels => ({
      saturated,
      permitQueued,
      unreachable: wasUnreachableSince(pool, reachability),
    });
    maybeSampleGauges(entry);

    if (typeof cb === "function") {
      return original((err, client, done) => {
        recordAcquire(startedAt, entry, labelsAtSettle(), err);
        cb(err, client, done);
      });
    }

    const result = original() as Promise<PoolClient>;
    return result.then(
      (client) => {
        recordAcquire(startedAt, entry, labelsAtSettle(), null);
        return client;
      },
      (err: unknown) => {
        recordAcquire(startedAt, entry, labelsAtSettle(), err);
        throw err;
      }
    );
  };

  (target as { connect: unknown }).connect = instrumented;
}

function recordAcquire(
  startedAt: number,
  entry: PoolCounters,
  labels: WaitLabels,
  err: unknown
): void {
  try {
    const waitedMs = Date.now() - startedAt;
    if (isAcquireTimeout(err)) {
      reportAcquireTimeout(entry, labels, waitedMs);
      emit(entry, { metric: "db_pool_acquire_timeout", count: 1 });

      emit(entry, {
        metric: "db_pool_acquire_wait",
        value: waitedMs,
        ...labels,
      });
      return;
    }

    if (err !== null && err !== undefined) {
      recordRefusal(entry, labels, waitedMs, err);
      if (!labels.unreachable) {
        return;
      }
    }

    if (waitedMs < ACQUIRE_WAIT_THRESHOLD_MS) {
      return;
    }

    if (!(labels.saturated || waitedMs >= SLOW_ACQUIRE_MS)) {
      const now = Date.now();
      if (now - lastAcquireWaitAt < ACQUIRE_WAIT_THROTTLE_MS) {
        return;
      }
      lastAcquireWaitAt = now;
    }

    emit(entry, { metric: "db_pool_acquire_wait", value: waitedMs, ...labels });
  } catch {
    warnSinkThrewOnce();
  }
}

function finishCheckout(pool: Pool, client: PoolClient): void {
  try {
    const startedAt = checkoutStartedAt.get(client);
    if (startedAt === undefined) {
      return;
    }
    checkoutStartedAt.delete(client);

    const heldMs = Date.now() - startedAt;
    if (heldMs < SLOW_CHECKOUT_MS) {
      const now = Date.now();
      if (now - lastCheckoutEmitAt < SAMPLE_INTERVAL_MS) {
        return;
      }
      lastCheckoutEmitAt = now;
    }

    emit(readCounters(pool), {
      metric: "db_pool_checkout_duration",
      value: heldMs,
    });
  } catch {
    warnSinkThrewOnce();
  }
}

function maybeSampleGauges(counters: PoolCounters): void {
  try {
    const now = Date.now();
    if (now - lastGaugeSampleAt < SAMPLE_INTERVAL_MS) {
      return;
    }
    lastGaugeSampleAt = now;

    emit(counters, { metric: "db_pool_in_use", value: counters.inUse });
    emit(counters, { metric: "db_pool_idle", value: counters.idle });
    emit(counters, { metric: "db_pool_total", value: counters.total });
    emit(counters, {
      metric: "db_pool_wait_queue_depth",
      value: counters.waitingCount,
    });
  } catch {
    warnSinkThrewOnce();
  }
}

export function isAcquireTimeout(err: unknown): boolean {
  return (
    err instanceof Error && err.message === DB_POOL_ACQUIRE_TIMEOUT_MESSAGE
  );
}

function readCounters(pool: Pool): PoolCounters {
  const total = pool.totalCount;
  const idle = pool.idleCount;
  return {
    poolMax: pool.options.max,
    waitingCount: pool.waitingCount,
    inUse: total - idle,
    idle,
    total,
  };
}

function emit(counters: PoolCounters, sample: SampleBody): void {
  const sink = sinkSlot.read();
  if (!sink) {
    warnSinkMissingOnce();
    return;
  }
  try {
    sink({ ...sample, ...counters });
  } catch {
    warnSinkThrewOnce();
  }
}

function warnSinkMissingOnce(): void {
  if (warnedSinkMissing) {
    return;
  }
  warnedSinkMissing = true;
  writeWarning({
    level: "warn",
    status: "warn",
    event: "db_pool_telemetry.sink_missing",
    message:
      "database: pool telemetry is not wired up; samples are being dropped. Call setPoolTelemetrySink() during startup to emit them.",
  });
}

function warnSinkThrewOnce(): void {
  if (warnedSinkThrew) {
    return;
  }
  warnedSinkThrew = true;
  writeWarning({
    level: "warn",
    status: "warn",
    event: "db_pool_telemetry.sink_failed",
    message:
      "database: the pool telemetry sink threw; samples are being dropped. Queries are unaffected.",
  });
}

function reportAcquireTimeout(
  counters: PoolCounters,
  labels: WaitLabels,
  waitedMs: number
): void {
  const now = Date.now();
  if (now - lastAcquireTimeoutWarnAt < ACQUIRE_TIMEOUT_WARN_WINDOW_MS) {
    suppressedAcquireTimeouts += 1;
    return;
  }
  lastAcquireTimeoutWarnAt = now;
  const suppressedSinceLastReport = suppressedAcquireTimeouts;
  suppressedAcquireTimeouts = 0;

  writeWarning({
    level: "warn",
    status: "warn",
    event: "db_pool.acquire_timeout",
    message: `database: ${DB_POOL_ACQUIRE_TIMEOUT_MESSAGE} — ${describeTimeoutCause(labels)}`,
    waitedMs,
    suppressedSinceLastReport,
    ...counters,
    ...labels,
  });
}

function describeTimeoutCause({ saturated, permitQueued }: WaitLabels): string {
  if (permitQueued) {
    return "this caller's unit of work had already spent its acquisition budget, so it queued for a permit before reaching the pool, and the queue that expired may be that one rather than the pool's.";
  }
  if (saturated) {
    return "the pg pool is saturated and this caller failed to acquire a connection.";
  }
  return "the pg pool was not saturated when this caller arrived, and what it then waited behind (callers that reached the pool first, or a slow new connection) is not recorded here.";
}

function wasPoolSaturated(counters: PoolCounters): boolean {
  return counters.idle === 0 && counters.total >= counters.poolMax;
}

export type PoolWarning = {
  level: "warn";
  status: "warn";
  event: string;
  message: string;
} & Record<string, unknown>;

export type PoolWarningWriter = (warning: PoolWarning) => void;

function writeWarning(warning: PoolWarning): void {
  const writer = warningWriterSlot.read();
  if (writer) {
    try {
      writer(warning);
      return;
    } catch {}
  }
  console.warn(JSON.stringify(warning));
}

/**
 * One line when a pool enters the unreachable state (ISS-10819). No monitor
 * reads it; it dates the episode an operator sees as `@unreachable:true` waits.
 */
export function reportPoolUnreachable(pool: Pool, failure: unknown): void {
  writeWarning({
    level: "warn",
    status: "warn",
    event: POOL_UNREACHABLE_EVENT,
    message: `database: the pg pool failed to open a connection; acquisitions retry for up to ${DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS}ms until one opens`,
    unreachable: true,
    errorCode: errorCode(failure),
    errorMessage: failure instanceof Error ? failure.message : String(failure),
    ...readCounters(pool),
  });
}

/** The matching line when the next new connection opens. */
export function reportPoolReachable(pool: Pool, unreachableMs: number): void {
  writeWarning({
    level: "warn",
    status: "warn",
    event: POOL_UNREACHABLE_EVENT,
    message: "database: the pg pool opened a connection again",
    unreachable: false,
    unreachableMs,
    ...readCounters(pool),
  });
}

/** pg's SQLSTATE or Node's errno code, when the failure carries one. */
export function errorCode(err: unknown): string | undefined {
  const parsed = ERROR_WITH_CODE.safeParse(err);
  return parsed.success ? parsed.data.code : undefined;
}

const POOL_UNREACHABLE_EVENT = "db_pool.unreachable";

const ERROR_WITH_CODE = z.object({ code: z.string() });

type ReachabilityAtArrival = { unreachable: boolean; episodes: number };

function readReachability(pool: Pool): ReachabilityAtArrival {
  return {
    unreachable: isPoolUnreachable(pool),
    episodes: unreachableEpisodes(pool),
  };
}

/** Unreachable at arrival, now, or for an episode that began and ended in between. */
function wasUnreachableSince(
  pool: Pool,
  atArrival: ReachabilityAtArrival
): boolean {
  return (
    atArrival.unreachable ||
    isPoolUnreachable(pool) ||
    unreachableEpisodes(pool) !== atArrival.episodes
  );
}

function recordRefusal(
  entry: PoolCounters,
  labels: WaitLabels,
  waitedMs: number,
  err: unknown
): void {
  const code = errorCode(err);
  emit(entry, {
    metric: "db_pool_acquire_refused",
    value: waitedMs,
    ...labels,
    ...(code === undefined ? {} : { errorCode: code }),
  });
}
