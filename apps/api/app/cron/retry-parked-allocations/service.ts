/**
 * ISS-14326 AC-8: re-attempts the sessions the refresh run parked.
 *
 * This route re-attempts ONE of the four park reasons: `statement_timeout`,
 * a session whose allocation statement exceeded
 * `REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS`. The claim's partial index
 * excludes every parked row, so no refresh run re-runs any of them; the other
 * three wait for a human or, for `abandoned` and `not_reconciled`, the
 * session's next enqueue. Before AC-6 the pull walk was what re-attempted it
 * — the walk knew nothing about parking and recomputed the session directly.
 * AC-6 made the walk a producer, so this route is where that re-attempt lives
 * now; without it a parked session is enqueued and unclaimable for ever
 * (ISS-14095).
 *
 * It is the same drain, not a second recompute path. The route unparks a
 * bounded batch and runs the drain over it with a budget this invocation can
 * actually afford, which the refresh run cannot: the refresh shares its 300s
 * with the fill and the settle, and this has nothing else to do.
 *
 * A session that exceeds even this budget is parked again by the drain and
 * waits for a human, per the operator (Cosimo Corrigan, 2026-11-16): "If you
 * can't (they take more that 5 minutes), we'll handle them manually."
 */
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { countOrganizationsNeedingAllocation } from "@/app/agent-sessions/service/attribution/allocation-materialization";
import type { SessionAllocationRecomputeDrainSummary } from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import {
  AllocationRunSource,
  drainDueSessionAllocationRecomputes,
  emitAllocationProjectionMetrics,
} from "@/app/agent-sessions/service/attribution/session-allocation-recompute-drain";
import {
  countClaimableSessionAllocationRecomputes,
  countParkedSessionAllocationRecomputes,
  releaseParkedSessionAllocationRecomputes,
} from "@/app/agent-sessions/service/attribution/session-allocation-recompute-queue";
import { admittedAttributionEvidenceOrganizationIds } from "@/lib/admitted-attribution-evidence-organizations";
import { readActiveOrganizationIds } from "../refresh-stale-allocations/service";

export type RetryParkedAllocationsSummary = {
  parked: number;
  /**
   * Of those, the ones parked as `abandoned`, `ambiguous_source` or
   * `not_reconciled`, which nothing here can release: they wait for a human
   * or, for all but `ambiguous_source`, the session's next enqueue.
   *
   * Reported beside `parked` rather than folded into it, because the two move
   * for different reasons and only the difference between them is work this
   * route can do. A run that reports `parked` above zero and `unparked` zero
   * is healthy when this accounts for the gap, and a defect when it does not.
   */
  parkedAwaitingHuman: number;

  claimable: number;
  unsettledCoverage: number | null;

  unparked: number;

  parkedAfter: number | null;

  recomputeQueue: SessionAllocationRecomputeDrainSummary | null;
};

export async function retryParkedAllocations(
  options: { now?: () => number; startedAt?: number } = {}
): Promise<RetryParkedAllocationsSummary> {
  const now = options.now ?? Date.now;
  const startedAt = options.startedAt ?? now();
  const parkedCensus = await countParkedSessionAllocationRecomputes();
  const claimable = await countClaimableSessionAllocationRecomputes({
    now: new Date(now()),
  });
  // The only guard left, and it reads "is there work", never "is this a good
  // time" (ISS-14864): the coverage read below is reported, not gated on, so
  // this is what keeps a run with nothing releasable from paying a fleet-wide
  // read, which walks every active organization and then counts the stale
  // population across the admitted ones. Three of the four park reasons are
  // not this route's to release, so a fleet whose parked rows all await a
  // human or an enqueue is the steady state, and that read buys nothing on it.
  //
  // `releasable`, not the total: this route releases only `statement_timeout`.
  // Gating on the total spent an invocation here every hour, releasing nothing.
  if (parkedCensus.releasable === 0) {
    return {
      claimable,
      parked: parkedCensus.total,
      parkedAwaitingHuman: parkedCensus.awaitingHuman,
      parkedAfter: null,
      recomputeQueue: null,
      unparked: 0,
      unsettledCoverage: null,
    };
  }
  const unparked = await releaseParkedSessionAllocationRecomputes(
    { limit: RETRY_PARKED_ALLOCATIONS_BATCH },
    new Date(now())
  );
  const deadline =
    startedAt +
    RETRY_PARKED_ALLOCATIONS_BUDGET_MS -
    RETRY_PARKED_ALLOCATIONS_SETTLE_MS;

  const recomputeQueue = await drainDueSessionAllocationRecomputes({
    deadline,
    now,
    perSessionBudgetMs: RETRY_PARKED_ALLOCATIONS_PER_SESSION_BUDGET_MS,
    sessionIds: unparked,
  });
  emitAllocationProjectionMetrics(
    recomputeQueue.projected,
    AllocationRunSource.RetryCron
  );
  // After the drain, because the claim's own budget is granted only within the
  // 10s between `startedAt` and the drain's deadline less that budget, and a
  // fleet-wide read ahead of the release spends it.
  const unsettledCoverage = await readUnsettledCoverage(unparked.length);

  let parkedAfter: number | null = null;
  try {
    parkedAfter = (await countParkedSessionAllocationRecomputes()).total;
  } catch (error) {
    log.error("[retry-parked-allocations] parked recount failed", {
      level: "error",
      status: "error",
      error: parseError(error),
      unparked: unparked.length,
    });
  }
  return {
    claimable,
    parked: parkedCensus.total,
    parkedAwaitingHuman: parkedCensus.awaitingHuman,
    parkedAfter,
    recomputeQueue,
    unparked: unparked.length,
    unsettledCoverage,
  };
}

const RETRY_PARKED_ALLOCATIONS_BATCH = 1;

export const RETRY_PARKED_ALLOCATIONS_BUDGET_MS = 290_000;

/**
 * Held back from the drain's deadline for the settle that follows it — the
 * park record of a session that timed out again, the coverage and parked
 * reads, and the summary log. The refresh run's equivalent reserve covers its
 * per-organization coverage reads and was MEASURED at 3.11s (2026-11-17), when
 * it also carried the cursor writes ISS-14393 AC-2 deleted; this run has no
 * writes there and one fleet-wide coverage read, which degrades to `null`
 * rather than failing the run, so the same 10s is generous (unmeasured here).
 */
export const RETRY_PARKED_ALLOCATIONS_SETTLE_MS = 10_000;

export const RETRY_PARKED_ALLOCATIONS_PER_SESSION_BUDGET_MS = 270_000;

/**
 * Reported, never gated on, so its failure must not fail the run: by the time
 * it runs the release and the recompute have committed.
 */
async function readUnsettledCoverage(unparked: number): Promise<number | null> {
  try {
    return await countOrganizationsNeedingAllocation(
      await admittedAttributionEvidenceOrganizationIds(
        await readActiveOrganizationIds()
      )
    );
  } catch (error) {
    log.error("[retry-parked-allocations] coverage read failed", {
      level: "error",
      status: "error",
      error: parseError(error),
      unparked,
    });
    return null;
  }
}
