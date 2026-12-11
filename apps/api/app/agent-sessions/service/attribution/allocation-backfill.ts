/**
 * ISS-13132 (PRD-802): materialize the stored allocation for sessions that
 * hold none, and recompute the ones whose stored projection has gone stale.
 *
 * One runner serves both, because the window ISS-13130 AC-2 opened — a
 * post-commit projection that failed, or a process that died between the
 * session commit and the write — leaves exactly the shape the one-time history
 * leaves: a session with no fresh row. A second mechanism for the second cause
 * would be two things to keep correct and one more to go silently wrong.
 *
 * ISS-14326 AC-6 made it a PRODUCER, and ISS-14393 AC-1 made its selection one
 * fleet-wide statement rather than a per-organization walk with a stored
 * cursor. It selects the sessions that need an allocation and enqueues them;
 * `session-allocation-recompute-drain.ts` is the only thing that recomputes
 * one. Before, this module recomputed a page itself
 * while the drain recomputed the queue, and the two did not share a definition
 * of stale — the staleness predicate here is now the one definition, and the
 * queue is the one work list.
 *
 * It is not a classifier or an allocation policy (PRD-800 "No second
 * allocation policy"). Everything that decides a value belongs to the
 * projection the drain calls; this module only chooses which sessions go in.
 */
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import {
  AllocationMaterializationReason,
  readAllocationMaterializationCoverage,
  readSessionsNeedingAllocation,
  type SessionNeedingAllocation,
} from "./allocation-materialization";
import { AttributionBackfillStatus } from "./attribution-backfill";
import { enqueueSessionAllocationRecomputes } from "./session-allocation-recompute-queue";

export const ALLOCATION_BACKFILL_PROGRESS_METRIC =
  "agent_sessions.attribution.allocation_backfill_progress";

export type AllocationBackfillCounts = {
  sessions: number;

  materialized: number;
  /**
   * ISS-14326 AC-6: enqueues this run performed. It replaced
   * `processed`/`stored`/`failed`/`skipped`, which described recomputation this
   * module no longer performs — a stored, refused or faulted session is now the
   * drain's outcome to report, and reporting it here would be a second,
   * lagging copy of the same number.
   */
  enqueued: number;
  selectedByReason: Record<AllocationMaterializationReason, number>;
};

export type AllocationBackfillProgress = {
  organizationId: string;
  counts: AllocationBackfillCounts;
};

export type AllocationBackfillOutcome = {
  /**
   * `Completed` only when the run enqueued everything it selected AND every
   * session of every named organization holds a fresh projection afterwards. A
   * session the projection keeps refusing still matches the predicate, so
   * enqueueing everything is not enough. `Running` otherwise, which leaves it
   * resumable from the stored rows themselves.
   */
  status: AttributionBackfillStatus;
  organizations: Record<string, AllocationBackfillCounts>;
  /**
   * Whether the run enqueued every session its selection returned. False means
   * the enqueue budget or the deadline cut it short and work is still waiting,
   * which is what the scheduled caller reports as a pending continuation.
   */
  enqueuedEverythingSelected: boolean;
};

export async function runAllocationBackfill(options: {
  /**
   * The organizations this run may touch: the flag-admitted set, passed as a
   * membership test to one fleet-wide selection rather than iterated.
   */
  organizationIds: readonly string[];
  /**
   * Stop after enqueueing this many sessions across every organization, and
   * read at most one row more than this.
   *
   * Required, with no default: the one-shot script reached the old optional
   * form with nothing set, so the budget was `Infinity` and the read was the
   * whole population. There is no ORDER BY either way (ISS-14393 AC-1) — the
   * measurement that removed it was about the sort, not the bound.
   */
  maxSessions: number;
  /** Called once per organization that had work, so a long run is observable. */
  onProgress?: (progress: AllocationBackfillProgress) => Promise<void> | void;
  /**
   * Stop starting new work once this returns true. A scheduled caller sets a
   * wall-clock budget BELOW its function's limit so the run ends while it can
   * still report, rather than being killed mid-run with nothing written.
   */
  isPastDeadline?: () => boolean;
  /**
   * Skip the post-run coverage reads when the run did not enqueue everything
   * it selected. Such a run reports Running whatever the reads say, so they
   * would only spend wall clock that grows with the organizations admitted
   * rather than the work done (ISS-13524).
   */
  skipCoverageWhenUnsettled?: boolean;
}): Promise<AllocationBackfillOutcome> {
  const organizationIds = [...new Set(options.organizationIds)];
  const organizations: Record<string, AllocationBackfillCounts> = {};
  for (const organizationId of organizationIds) {
    organizations[organizationId] = emptyCounts();
  }
  const isPastDeadline = options.isPastDeadline ?? (() => false);
  // Checked before the SELECTION, not just before each organization: the read
  // is the run's most expensive statement, and one issued past the deadline
  // spends the window the caller reserved for reporting and enqueues nothing.
  const pastDeadlineBeforeSelection = isPastDeadline();
  // One statement for the whole fleet. There is no resume position to carry:
  // a session this run enqueues holds a request, so the next run's selection
  // does not return it (`NOT_ALREADY_ENQUEUED`), and an interrupted run simply
  // selects what is left.
  const selected = pastDeadlineBeforeSelection
    ? []
    : await readSessionsNeedingAllocation({
        limit: options.maxSessions + 1,
        organizationIds,
      });
  // The extra row IS the signal: selecting more than the budget means work was
  // left for the next run.
  let enqueuedEverythingSelected =
    !pastDeadlineBeforeSelection && selected.length <= options.maxSessions;
  const admitted = admitWithinBudget(selected, options.maxSessions);
  for (const [organizationId, sessions] of admitted) {
    // Seeded rather than skipped: the selection filters on this same admitted
    // set, so an organization missing here is impossible — and the `continue`
    // it replaces would have dropped the sessions while still reporting the
    // run complete.
    const counts = organizations[organizationId] ?? emptyCounts();
    organizations[organizationId] = counts;
    // Checked BEFORE the organization rather than after, so the run stops
    // while it can still report instead of being killed mid-enqueue.
    if (isPastDeadline()) {
      enqueuedEverythingSelected = false;
      break;
    }
    // One statement per organization. `implementationPendingSessionIds` is
    // empty because a backfill derives no evidence: nothing about these
    // sessions is in flight while it runs, which is why PRD-800's rollout runs
    // ISS-12552's evidence backfill for an organization before this one.

    // `alone` keeps this producer's reach at one session per request. It
    // selects every session needing an allocation, so a sibling arrives in its
    // own right; expanding each request as well would re-read the same
    // session's whole token history once per member of its identity group. A
    // writer's enqueue still expands: the upsert ANDs the flag, so its `false`
    // wins over this `true`.
    counts.enqueued += await enqueueSessionAllocationRecomputes({
      alone: true,
      implementationPendingSessionIds: new Set(),
      organizationId,
      sessionIds: sessions.map((session) => session.sessionArtifactId),
    });
    for (const session of sessions) {
      counts.selectedByReason[session.reason] += 1;
    }
    await reportProgress(organizationId, counts, options.onProgress);
  }

  // including those with nothing to enqueue: a card's denominator is owed

  if (enqueuedEverythingSelected || !options.skipCoverageWhenUnsettled) {
    for (const [organizationId, counts] of Object.entries(organizations)) {
      await refreshCoverage(organizationId, counts);
    }
  }
  const complete = Object.values(organizations).every(
    (counts) => counts.materialized === counts.sessions
  );
  return {
    enqueuedEverythingSelected,
    organizations,
    status:
      enqueuedEverythingSelected && complete
        ? AttributionBackfillStatus.Completed
        : AttributionBackfillStatus.Running,
  };
}

/**
 * Takes the run's enqueue budget off the front of the selection and groups it
 * by organization, because the recompute request carries `organization_id` on
 * the row and the enqueue is one statement per organization.
 *
 * The order is the selection's own, which the planner decides and nothing here
 * sorts. ISS-14393 withdrew the fairness question rather than deferring it:
 * ISS-14103's slicing-policy AC is withdrawn, so neither per-organization
 * slicing nor a per-organization resume position returns without a new operator
 * ruling (paraphrased, not quoted — the recorded wording is on the ticket) — and this budget
 * converges without one: an enqueued session holds a request, so
 * `NOT_ALREADY_ENQUEUED` drops it from the next selection and successive runs
 * take what is left rather than the same rows again.
 */
function admitWithinBudget(
  selected: readonly SessionNeedingAllocation[],
  maxSessions: number
): Map<string, SessionNeedingAllocation[]> {
  const budget = Math.max(0, Math.trunc(maxSessions));
  const admitted = selected.slice(0, budget);
  const byOrganization = new Map<string, SessionNeedingAllocation[]>();
  for (const session of admitted) {
    const bucket = byOrganization.get(session.organizationId);
    if (bucket === undefined) {
      byOrganization.set(session.organizationId, [session]);
    } else {
      bucket.push(session);
    }
  }
  return byOrganization;
}

async function refreshCoverage(
  organizationId: string,
  counts: AllocationBackfillCounts
): Promise<void> {
  const coverage = await readAllocationMaterializationCoverage(organizationId);
  counts.sessions = coverage.sessions;
  counts.materialized = coverage.materialized;
}

async function reportProgress(
  organizationId: string,
  counts: AllocationBackfillCounts,
  onProgress:
    | ((progress: AllocationBackfillProgress) => Promise<void> | void)
    | undefined
): Promise<void> {
  await refreshCoverage(organizationId, counts);

  // described recomputation this producer no longer performs, so emitting them

  emitTelemetryMetric({
    enqueued: counts.enqueued,
    level: "info",
    materialized: counts.materialized,
    metric: ALLOCATION_BACKFILL_PROGRESS_METRIC,
    organizationId,
    sessions: counts.sessions,
    status: "ok",
  });
  await onProgress?.({ counts: { ...counts }, organizationId });
}

function emptyCounts(): AllocationBackfillCounts {
  return {
    enqueued: 0,
    materialized: 0,
    selectedByReason: {
      [AllocationMaterializationReason.Absent]: 0,
      [AllocationMaterializationReason.StaleContractVersion]: 0,
      [AllocationMaterializationReason.StalePolicyVersion]: 0,
      [AllocationMaterializationReason.StaleSessionWrite]: 0,
    },
    sessions: 0,
  };
}
