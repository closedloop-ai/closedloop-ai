export const DB_POOL_MAX_IAM = 20;

export const DB_POOL_MAX_DATABASE_URL_DEFAULT = 10;

/**
 * How long a caller may wait for a pooled connection before the acquisition
 * fails, on **both** branches (FEA-3315).
 *
 * pg's `connectionTimeoutMillis` bounds two things at once: the TCP/TLS/IAM
 * handshake for a brand-new connection, and the time a caller spends queued
 * behind a saturated pool. The second is the one that matters here — pg-pool
 * only arms a timer when this option is set (`pg-pool@3.13.0/index.js:206`
 * short-circuits to an untimed `_pendingQueue.push` when it is falsy), so the
 * `DATABASE_URL` branch previously queued the 11th concurrent caller
 * indefinitely: no timeout, no error, no failed request.
 *
 * 30s is the value the IAM branch has run in production since PRD-528, and it
 * is shared rather than re-picked per branch on purpose. It is long enough that
 * a genuinely slow first handshake to RDS is not mistaken for saturation, and
 * it is the bound the `cl-api / cl-mcp — pg pool-acquire timeouts` monitor runbook
 * already documents. A second, smaller, unproven number for the other branch
 * would buy a faster failure at the cost of a new false-failure mode and a
 * constant nobody could justify.
 *
 * On expiry pg rejects with the exact message
 * `timeout exceeded when trying to connect`, which is the string that monitor
 * alerts on and that `pool-telemetry.ts` classifies as
 * `db_pool_acquire_timeout`.
 *
 * It holds while the pool is reachable. While new connections are failing, an
 * acquisition retries past it up to `DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS`
 * (ISS-10819, `unreachable-retry.ts`), so a failover does not raise that literal.
 */
export const DB_POOL_ACQUIRE_TIMEOUT_MS = 30_000;

export const DB_POOL_ACQUIRE_TIMEOUT_MESSAGE =
  "timeout exceeded when trying to connect";

export const DB_ACQUISITION_BUDGET_MAX = Math.floor(
  DB_POOL_MAX_DATABASE_URL_DEFAULT / 2
);

/**
 * How long one acquisition may keep waiting and retrying while the pool cannot
 * open connections, counted from when it reaches the acquisition gate, so a
 * permit wait spends the same budget (ISS-10819, `pool-reachability.ts`
 * `acquisitionDeadline`). Separate from
 * `DB_POOL_ACQUIRE_TIMEOUT_MS`, which still governs a reachable, saturated pool.
 *
 * Perrin Upcott's ruling of 2026-12-01 on the ISS-10819 remedy design (thread
 * 01a231b2-7921). Measured outages it must outlast: 46.5s with no 200 on stage
 * (2026-12-01), about 36s on api-stage and 57s on api-ecs (2026-11-30), and 83s
 * from shutdown to completed on prod (2026-09-21). It stays below api-prod's
 * 300s function limit and api-ecs's 350s ALB idle timeout.
 */
export const DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS = 90_000;

/**
 * Mean pause between retries of an acquisition while the pool is unreachable
 * (ISS-10819). The median time a failing IAM login (`28000`) took on api-stage
 * in the 2026-12-01 stage failover (456 failures, 64ms to 13.7s, p50 1,152ms;
 * remedy design §2). Each pause is drawn uniformly from [0, 2x) this value
 * (`unreachable-retry.ts` `retryPauseMs`), so callers and instances do not
 * retry on one beat, and a retrying caller adds about this much latency after
 * recovery on average.
 */
export const DB_POOL_UNREACHABLE_RETRY_DELAY_MS = 1152;

/**
 * pg's client-side `query_timeout` on both runtime pool branches (ISS-14878,
 * folded into the ISS-10819 remedy). A statement on a connection whose server
 * vanished otherwise waits for the platform to kill the request (api-prod 300s,
 * api-stage 600s, api-ecs ALB 350s). Perrin Upcott's ruling of 2026-12-01: above
 * prod's longest legitimate statement and below 300s.
 *
 * The 2026-12-01 reading of prod's RDS log (30d, every statement of 1s or more
 * by `vercel_iam` from the Vercel egress IPs): longest statement a completed
 * request waited on 283.5s (the Insights activity heatmap, `GET
 * /insights/utilization`), longest under 300s 287.0s, longest cron 222.5s. The
 * 83 that ran 300s or longer were orphans whose callers the route limit had
 * already killed, which Perrin Upcott ruled not legitimate (2026-12-01, choosing
 * 295s). 295s clears 287.0s by 8s and stays 5s under api-prod's 300s.
 */
export const DB_QUERY_TIMEOUT_MS = 295_000;

/**
 * `withDb.tx`'s bound on waiting for its connection, passed to Prisma as
 * `maxWait` when the caller gives none. It is Prisma 7.10.1's own default
 * (`transactionOptions.maxWait ?? 2e3` in `runtime/client.js`), which Perrin
 * Upcott's ruling of 2026-12-01 (ISS-10819, item 5) keeps as the interactive
 * transaction's acquire bound. The acquisition beneath stops retrying at the
 * same point (`pool-reachability.ts` `withAcquisitionWait`).
 */
export const DB_TRANSACTION_MAX_WAIT_MS = 2000;
