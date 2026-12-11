/**
 * ISS-13513 (PRD-802): the scheduled replacement for the inline recomputation
 * ISS-13517 removed from the request path.
 *
 * It owns no allocation logic. ISS-13132's `runAllocationBackfill` already
 * selects the sessions whose projection is missing or stale, so this module
 * only decides WHICH organizations that runner may touch, and for how long.
 * There is no order left to decide: ISS-14393 replaced the per-organization
 * rotation with one fleet-wide selection. A second runner would be a second
 * thing to keep correct (PRD-800 "No second allocation policy").
 *
 * The flag decision is the one piece that cannot be deferred to the runner:
 * `runAllocationBackfill` has no gate of its own, because ISS-13132 put
 * `assertAttributionEvidenceOnForOrganizations` in the script entry rather than
 * the runner. An organization the flag excludes is therefore never NAMED to the
 * runner, which is what keeps its stored rows untouched rather than merely
 * unwritten (ISS-13309).
 *
 * There is no fairness position to share any more — ISS-14393 deleted the
 * cursor rows ISS-13561's overlap question was about. Two runs overlapping now
 * compete through the queue itself: an enqueued session holds a request, so the
 * second run's selection does not return it.
 *
 * ISS-13664: each run also drains the recompute queue the request path
 * enqueues into. Since ISS-14326 AC-6 the walk only produces, so the run fills
 * the queue first and the drain then takes the whole middle.
 */
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { runAllocationBackfill } from "@/app/agent-sessions/service/attribution/allocation-backfill";
import type { AttributionBackfillStatus } from "@/app/agent-sessions/service/attribution/attribution-backfill";
import {
  AllocationRunSource,
  drainDueSessionAllocationRecomputes,
  emitAllocationProjectionMetrics,
  type SessionAllocationRecomputeDrainSummary,
} from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import { readSessionAllocationQueueCensus } from "@/app/agent-sessions/service/attribution/session-allocation-recompute-queue";
import { ACTIVE_ORGANIZATION_WHERE } from "@/app/cron/sample-session-ingestion-health/service/active-organization-where";
import { admittedAttributionEvidenceOrganizationIds } from "@/lib/admitted-attribution-evidence-organizations";

const LOG_PREFIX = "[refresh-stale-allocations]";

/**
 * Everything the FILL reports. The drain's record and the parked population are
 * added by the run, so neither can be mistaken for a number the fill produced.
 *
 * Named for the fill, not the walk ISS-14326 AC-6 retired.
 */
export type RefreshFillSummary = Omit<
  AllocationRefreshSummary,
  "recomputeQueue" | "parkedSessions" | "parkedOrganizations"
>;

export type AllocationRefreshSummary = {
  organizations: number;
  /** Of those, the ones the flag admitted, which the one selection covers. */
  refreshedOrganizations: number;

  gatedOrganizations: number;

  failedOrganizations: number;
  /**
   * True when the run did not enqueue every session it selected. Not a
   * truncation: an enqueued session holds a request, so the remainder is
   * carried by the predicate itself and the next run selects what is left. A
   * run permanently in this state is one whose budget is too small.
   */
  continuationPending: boolean;
  /** Enqueues the fill performed this run (ISS-14326 AC-6). */
  enqueued: number;

  parkedSessions: number | null;
  parkedOrganizations: number | null;
  status: AttributionBackfillStatus;

  recomputeQueue: SessionAllocationRecomputeDrainSummary | null;
};

/**
 * `maxSessions` comes from the route so the cap stays where a human looks for
 * it (AC-3). A refused session is charged as well as a stored one: its
 * token-history read costs the same, and uncharged refusals made a run's read
 * ceiling every refused session in the fleet plus `maxSessions`. Charging them
 * is only safe because a session this run enqueues holds a request and a
 * refused one is parked, and the selection excludes both (ISS-14095,
 * ISS-14393 AC-4) — without that exclusion a run would spend its whole budget
 * re-selecting the same refusals and never reach the sessions behind them.
 * ISS-13524's per-organization cursor is what carried this before AC-2
 * deleted it.
 */
export async function refreshStaleAllocations(
  maxSessions: number,
  options: { now?: () => number; startedAt?: number } = {}
): Promise<AllocationRefreshSummary> {
  const now = options.now ?? Date.now;

  const startedAt = options.startedAt ?? now();

  const deadline =
    startedAt +
    REFRESH_STALE_ALLOCATIONS_BUDGET_MS -
    REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS;
  const active = await readActiveOrganizationIds();
  const admitted = await admittedAttributionEvidenceOrganizationIds(active);

  // share. Draining first starved the fill outright: on any run whose queue

  // fill's first `isPastDeadline()` was already true, and nothing was enqueued
  // for any organization. That is the backlog this ticket is about, so the one
  // run that must enqueue is the one that never did.

  const outcome = await runAllocationBackfill({
    isPastDeadline: () => now() >= deadline,
    maxSessions,
    organizationIds: admitted,
    skipCoverageWhenUnsettled: true,
  });
  const recomputeQueue = await drainRecomputeQueue(deadline, now);
  if (recomputeQueue !== null) {
    emitAllocationProjectionMetrics(
      recomputeQueue.projected,
      AllocationRunSource.RefreshCron
    );
  }
  const parked = await reportQueueCensus();
  return {
    ...summarize(active.length, admitted.length, outcome, recomputeQueue),
    parkedOrganizations: parked?.parkedOrganizationCount ?? null,
    parkedSessions: parked?.parked ?? null,
    recomputeQueue,
  };
}

/**
 * ISS-14096 AC-1 and ISS-14097 AC-1: publishes both of the queue's populations
 * so neither is observable only by querying production by hand.
 *
 * It runs HERE, on a cron that fires six times an hour whatever the fleet is
 * doing, rather than on `/cron/retry-parked-allocations`, which fires once an
 * hour (operator ruling 2026-11-18). That route's own census is a fleet
 * scalar, so it could not carry the per-organization breakdown below even on a
 * run that took it. Until ISS-14864 the stated reason was that route's
 * coverage gate, which made it a no-op across the whole fleet at once; the
 * gate is gone and the placement stands on cadence and on scope.
 *
 * One series per organization is the breakdown; the fleet metric carries the
 * exact total beside the number of series emitted, so a breakdown the limit
 * truncated is visible rather than a quiet undercount.
 *
 * A failure here reports null and nothing else: this is a measurement of the
 * lane, and it must not be able to fail the lane. It sits in the post-deadline
 * reserve, so it is one statement and no fan-out.
 */
async function reportQueueCensus(): Promise<{
  parked: number;
  parkedOrganizationCount: number;
} | null> {
  try {
    const census = await readSessionAllocationQueueCensus();

    const parkedSeries = census.organizations.filter(
      (organization) => organization.parked > 0
    );
    const backlogSeries = census.organizations.filter(
      (organization) => organization.claimable > 0
    );
    for (const organization of parkedSeries) {
      emitTelemetryMetric({
        metric: ALLOCATION_PARKED_SESSIONS_METRIC,
        level: "info",
        status: "ok",
        organizationId: organization.organizationId,
        value: organization.parked,
      });
    }
    for (const organization of backlogSeries) {
      emitTelemetryMetric({
        metric: ALLOCATION_BACKLOG_DEPTH_METRIC,
        level: "info",
        status: "ok",
        organizationId: organization.organizationId,
        value: organization.claimable,
      });
    }
    emitTelemetryMetric({
      metric: ALLOCATION_PARKED_SESSIONS_FLEET_METRIC,
      level: "info",
      status: "ok",
      value: census.parked,
      organizations: census.parkedOrganizationCount,
      reportedOrganizations: parkedSeries.length,
    });
    emitTelemetryMetric({
      metric: ALLOCATION_BACKLOG_DEPTH_FLEET_METRIC,
      level: "info",
      status: "ok",
      value: census.claimable,
      organizations: census.claimableOrganizationCount,
      reportedOrganizations: backlogSeries.length,
    });
    return census;
  } catch (error) {
    log.error(`${LOG_PREFIX} queue census read failed`, {
      level: "error",
      status: "error",
      error: parseError(error),
    });
    return null;
  }
}

async function drainRecomputeQueue(
  deadline: number,
  now: () => number
): Promise<SessionAllocationRecomputeDrainSummary | null> {
  try {
    return await drainDueSessionAllocationRecomputes({
      deadline,
      now,
      perSessionBudgetMs: REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS,
    });
  } catch (error) {
    log.error(`${LOG_PREFIX} recompute queue drain failed`, {
      level: "error",
      status: "error",
      error: parseError(error),
    });
    return null;
  }
}

export async function readActiveOrganizationIds(): Promise<string[]> {
  const organizations = await withDb((db) =>
    db.organization.findMany({
      where: ACTIVE_ORGANIZATION_WHERE,
      select: { id: true },
    })
  );
  return organizations.map((organization) => organization.id);
}

function summarize(
  organizations: number,
  admittedOrganizations: number,
  outcome: Awaited<ReturnType<typeof runAllocationBackfill>>,
  recomputeQueue: SessionAllocationRecomputeDrainSummary | null
): RefreshFillSummary {
  const summary: RefreshFillSummary = {
    continuationPending: !outcome.enqueuedEverythingSelected,
    enqueued: 0,

    failedOrganizations: recomputeQueue?.failedOrganizations ?? 0,
    gatedOrganizations: organizations - admittedOrganizations,
    organizations,
    refreshedOrganizations: admittedOrganizations,
    status: outcome.status,
  };
  for (const counts of Object.values(outcome.organizations)) {
    summary.enqueued += counts.enqueued;
  }
  return summary;
}

/**
 * Wall-clock budget for ONE run, below the route's `maxDuration = 300`.
 *
 * The point is not to save time but to end the run while it can still log its
 * summary and answer: a run Vercel kills at 300s writes nothing, reports
 * nothing, and the AC-5 monitor reads it as a cron that never fired.
 *
 * It was 240s, which left a 60s tail reserve carried over from
 * `backfill-pensero-delivery` rather than measured here. **Measured against
 * production 2026-11-17** (ISS-14326), 15 organizations: the tail this reserve
 * exists for — then the per-organization coverage reads and cursor writes —
 * cost **3.11s**, 77% of it one organization's 48,272-session scan. ISS-14393
 * AC-2 deleted the cursor writes, so that figure is now an upper bound; the
 * coverage reads it was mostly made of are unchanged and un-remeasured. 290s keeps a
 * 10s reserve, a 3.2x margin on the measurement, and hands the 50s the old
 * number was holding back to the drain.
 *
 * Re-measure before raising it again: the tail scales with the LARGEST
 * organization's session count, not with the number of organizations.
 */
export const REFRESH_STALE_ALLOCATIONS_BUDGET_MS = 290_000;

/**
 * ISS-14326 AC-1: how long ONE session may spend before the drain judges it
 * too slow to allocate and parks it.
 *
 * **Derived from a measurement, by the operator's rule** (Cosimo Corrigan,
 * 2026-11-17): "make the max session processing time one minute less than
 * what's left". Measured against production the same day, 15 organizations:
 *
 * | phase | measured |
 * |---|---|
 * | fill the queue (one page read per organization) | 5.56s |
 * | settle (coverage reads, cursor writes) | 3.11s |
 *
 * The settle measurement predates ISS-14393 AC-2, which deleted the cursor
 * writes; the budget keeps the measured figure rather than a smaller one
 * nobody has measured.
 *
 * 300s of `maxDuration` less both phases leaves 291.3s for the drain; one
 * minute less than that is 231s, rounded down to 220s for headroom as the
 * fleet's largest organization grows.
 *
 * This supersedes an earlier 240s, which was the operator's "4 minutes" taken
 * literally and could never fire: it exceeded the run's own deadline of
 * `BUDGET_MS - POST_STATEMENT_MS`, so no claim ever had its whole budget and
 * the drain parked nothing. The claim that AC-6 would resolve that by giving
 * the queue the whole run was wrong — the whole run was still 239s — and the
 * fix was to measure the two phases around the drain rather than to reason
 * about them.
 */
export const REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS = 220_000;

/**
 * ISS-13747: the work that follows an allocation statement inside
 * {@link REFRESH_STALE_ALLOCATIONS_BUDGET_MS}, held back from the statement's
 * deadline: the projection's write and commit, or the record of a timed-out
 * session, then the page's coverage read and the organization's cursor advance
 * (which ISS-14393 AC-2 deleted). Measured 2026-11-11 on PG 16.4 with production's settings, Docker on
 * a shared Mac at 1-minute load 31 to 35, synthetic organization of 3,004
 * sessions: from a 2,273,350-event session's statement being cancelled at its
 * deadline to the fill settling its cursor, 360, 409 and 825 ms; from a stored
 * session's statement ending to its write committing, 49 to 53 ms, plus 4 to
 * 20 ms for the coverage read and 1 to 40 ms for the cursor write. The largest,
 * 825 ms, rounded up to the second; not measured on production.
 *
 * **Raised from 1 s to 20 s, 2026-11-18.** The 1 s covers the measurement
 * above and nothing else, because it was sized when `BUDGET_MS` was 240 s and
 * the sentence here read "the work after the walk keeps the 60 s between the
 * budget and `maxDuration`". ISS-14326 took the budget to 290 s and collapsed
 * that cushion to 10 s without resizing this, so the run had 11 s for work the
 * 60 s had been carrying (Perrin Upcott, ISS-14326 thread 01a1eb44).
 *
 * What actually runs after the deadline is the last claim's tail: its
 * `readDatabaseClock` and the projection's write, neither reached by
 * `statementDeadline` (which reaches only `runBudgetedReads`), then the
 * claim's settle, reschedule or release, any sibling park or enqueue,
 * `releaseSessionAllocationRecomputeClaims` for the claims no lane started,
 * `countClaimableSessionAllocationRecomputes` in the drain's `finish`,
 * `reportParkedPopulation`'s one breakdown statement, and the run's summary. A
 * claim cannot START past the deadline, so this is the reserve for the one
 * already running, not a per-claim grant.
 *
 * The 3.11 s measured across 15 organizations on 2026-11-17 is NOT in that
 * set: `runAllocationBackfill` returns before `drainRecomputeQueue` is
 * reached, so the coverage reads it timed — and the cursor writes ISS-14393
 * AC-2 deleted — are spent before the drain starts (tamsinb, #10023).
 *
 * **The clock read's lock wait is bounded; the write's is not.** Prisma's
 * interactive-transaction `timeout` is not a bound: on expiry 7.10.1's
 * `TransactionManager.#startTransactionTimeout` sends `ROLLBACK` as an ordinary
 * query on the same pg client and then releases it, and the pg adapter's
 * `PgTransaction.performIO` holds no cancel path, so an unbounded `FOR SHARE`
 * queued behind an ingest writer blocks until that writer commits and the
 * `ROLLBACK` queues behind it (marisolashgrove and tamsinb, #10023). So
 * `readDatabaseClock` sets `lock_timeout` to
 * `ALLOCATION_CLOCK_LOCK_TIMEOUT_MS` (5 s, in
 * `session-allocation-projection.ts`) and the drain gives that session
 * back to the queue (operator ruling, Cosimo Corrigan, 2026-11-18). The
 * projection's write transaction still sets none, and the only writer it can
 * queue behind is another pass over the same session's allocation row, so this
 * 20 s is a reserve against that remaining wait and not a proven worst case.
 */
export const REFRESH_STALE_ALLOCATIONS_POST_STATEMENT_MS = 20_000;

export const ALLOCATION_PARKED_SESSIONS_METRIC =
  "agent_sessions.attribution.allocation_parked_sessions";

export const ALLOCATION_PARKED_SESSIONS_FLEET_METRIC =
  "agent_sessions.attribution.allocation_parked_sessions_fleet";

export const ALLOCATION_BACKLOG_DEPTH_METRIC =
  "agent_sessions.attribution.allocation_backlog_depth";

export const ALLOCATION_BACKLOG_DEPTH_FLEET_METRIC =
  "agent_sessions.attribution.allocation_backlog_depth_fleet";
