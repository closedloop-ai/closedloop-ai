import { withDbAcquisitionBudget } from "@repo/database/acquisition-budget";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import type { LimitFunction } from "p-limit";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { createDbFanoutLimiter, mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  type AllocationInvalidationWork,
  SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT,
  setAllocationInvalidationEnqueuer,
  takeRecordedAllocationInvalidations,
} from "./allocation-invalidation-sink";
import {
  type AllocationProjectionOutcome,
  AllocationProjectionSkip,
  emptyProjectionTally,
  persistSessionAllocationProjection,
  type SessionAllocationProjectionTally,
  tallyProjection,
} from "./session-allocation-projection";
import { enqueueSessionAllocationRecomputes } from "./session-allocation-recompute-queue";
import type { SessionAllocationTimeoutPhase } from "./session-allocation-sql";

export const SESSION_ALLOCATION_RECOMPUTE_EVENT =
  "session_allocation_recompute" as const;

export async function recomputeRecordedAllocationInvalidations(): Promise<void> {
  await recomputeInvalidatedAllocations(takeRecordedAllocationInvalidations());
}

export async function recomputeInvalidatedAllocations(
  work: AllocationInvalidationWork
): Promise<void> {
  for (const [organizationId, held] of work) {
    if (
      !(await shouldRecomputeForOrganization(
        organizationId,
        held.sessionIds.size
      ))
    ) {
      continue;
    }
    const startedAt = Date.now();
    const { deferredSiblingIds, siblingReadFailedSessionIds, targetCount } =
      await recomputeSessionsWithSiblings({
        organizationId,
        ...held,
      });
    log.info(SESSION_ALLOCATION_RECOMPUTE_EVENT, {
      level: "info",
      status: "ok",
      organizationId,
      namedSessionCount: held.sessionIds.size,
      targetCount,
      elapsedMs: Date.now() - startedAt,
    });
    await enqueueOrLog({
      organizationId,
      sessionIds: deferredSiblingIds,
      implementationPendingSessionIds: held.implementationPendingSessionIds,
      alone: true,
    });

    await enqueueOrLog({
      organizationId,
      sessionIds: siblingReadFailedSessionIds,
      implementationPendingSessionIds: held.implementationPendingSessionIds,
    });
  }
  work.clear();
}

async function enqueueOrLog(input: {
  organizationId: string;
  sessionIds: readonly string[];
  implementationPendingSessionIds: ReadonlySet<string>;
  alone?: boolean;
}): Promise<void> {
  if (input.sessionIds.length === 0) {
    return;
  }
  try {
    await enqueueSessionAllocationRecomputes(input);
  } catch (error) {
    log.warn(SESSION_ALLOCATION_INVALIDATION_FAILED_EVENT, {
      level: "warn",
      status: "warn",
      organizationId: input.organizationId,
      sessionCount: input.sessionIds.length,
      error: parseError(error),
    });
  }
}

/**
 * Recomputes the named sessions plus the copies and forks whose shares move
 * with them (ISS-13131 AC-2), reporting a thrown projection and a faulted
 * sibling read for a caller that retries. Every target that was read is
 * projected either way, so losing a sibling never loses the session that was
 * actually written.
 *
 * `isPastDeadline` and {@link SIBLING_EXPANSION_MAX_TARGETS} bound the
 * siblings only: the named sessions always run, and a sibling not started by
 * the deadline, or past the cap, is returned in `deferredSiblingIds` for the
 * caller to carry. `statementDeadline` bounds
 * every target's allocation statements; a target that runs out of time is
 * returned in `timedOutSessionIds` rather than as a failed projection, for
 * the caller to record (ISS-13747; Perrin Upcott, 2026-11-11: "a session whose
 * statement times out is recorded and skipped"). A target whose clock read
 * could not take its share lock in time is returned in
 * `clockLockedSessionIds`, which is a third thing again: neither a fault nor
 * the session being too slow, so the caller gives it another run rather than
 * parking it (operator ruling, Cosimo Corrigan, 2026-11-18). A target the
 * kernel refused on an ambiguous tie is returned in
 * `ambiguousSourceSessionIds`, which the caller parks under its own reason
 * (operator ruling, Cosimo Corrigan, 2026-11-30); ambiguity is symmetric, so a
 * tie reaches this list through both of its sessions. Every OTHER refusal is
 * returned in `notReconciledSessionIds`, which the caller reads for the claimed
 * session alone: those refusals are not symmetric, so a sibling in the list
 * reaches its own park through its own claim on a later pass rather than being
 * parked on another session's evidence.
 */
export async function recomputeSessionsWithSiblings(input: {
  organizationId: string;
  sessionIds: ReadonlySet<string>;
  implementationPendingSessionIds: ReadonlySet<string>;
  isPastDeadline?: () => boolean;
  statementDeadline?: number;

  limiter?: LimitFunction;
  /** Runs once the siblings are known and before any target's inputs are read. */
  beforeProjecting?: (targetIds: readonly string[]) => Promise<void>;
}): Promise<{
  projectionFailed: boolean;
  siblingReadFailed: boolean;

  siblingReadFailedSessionIds: string[];
  deferredSiblingIds: string[];
  timedOutSessionIds: string[];
  timeoutPhases: ReadonlyMap<string, SessionAllocationTimeoutPhase>;
  clockLockedSessionIds: string[];
  ambiguousSourceSessionIds: string[];
  notReconciledSessionIds: string[];

  projected: SessionAllocationProjectionTally;

  targetCount: number;
}> {
  const expanded = expandToSiblings(input.sessionIds);
  const namedIds = [...input.sessionIds];
  const siblingIds = [...expanded.targets].filter(
    (agentSessionId) => !input.sessionIds.has(agentSessionId)
  );
  const room = Math.max(0, SIBLING_EXPANSION_MAX_TARGETS - namedIds.length);
  const admittedSiblingIds = siblingIds.slice(0, room);
  await input.beforeProjecting?.([...namedIds, ...admittedSiblingIds]);
  const project = async (agentSessionId: string) => ({
    agentSessionId,
    outcome: await persistSessionAllocationProjection({
      organizationId: input.organizationId,
      agentSessionId,
      implementationPending:
        input.implementationPendingSessionIds.has(agentSessionId),
      statementDeadline: input.statementDeadline,
    }),
  });

  const limiter = input.limiter ?? createDbFanoutLimiter();
  const outcomes = await withDbAcquisitionBudget(async () => [
    ...(await mapWithDbConcurrency(namedIds, project, limiter)),
    ...(await mapWithDbConcurrency(
      admittedSiblingIds,
      async (agentSessionId) =>
        input.isPastDeadline?.()
          ? { agentSessionId, outcome: null }
          : await project(agentSessionId),
      limiter
    )),
  ]);
  const buckets = emptyTargetOutcomeBuckets(siblingIds.slice(room));
  for (const { agentSessionId, outcome } of outcomes) {
    bucketTargetOutcome(buckets, agentSessionId, outcome);
  }
  return {
    projectionFailed: buckets.projectionFailed,
    projected: buckets.projected,
    targetCount: expanded.targets.size,
    siblingReadFailed: expanded.siblingReadFailedIds.size > 0,
    siblingReadFailedSessionIds: [...expanded.siblingReadFailedIds],
    deferredSiblingIds: buckets.deferredSiblingIds,
    timedOutSessionIds: buckets.timedOutSessionIds,
    timeoutPhases: buckets.timeoutPhases,
    clockLockedSessionIds: buckets.clockLockedSessionIds,
    ambiguousSourceSessionIds: buckets.ambiguousSourceSessionIds,
    notReconciledSessionIds: buckets.notReconciledSessionIds,
  };
}

async function shouldRecomputeForOrganization(
  organizationId: string,
  sessionCount: number
): Promise<boolean> {
  if (sessionCount === 0) {
    return false;
  }
  return await isAttributionEvidenceEnabledForOrganization(organizationId);
}

function expandToSiblings(sessionIds: ReadonlySet<string>): {
  targets: Set<string>;
  siblingReadFailedIds: Set<string>;
} {
  return { targets: new Set(sessionIds), siblingReadFailedIds: new Set() };
}

export function registerSessionAllocationInvalidationEnqueuer(): void {
  setAllocationInvalidationEnqueuer(async (input) => {
    await enqueueSessionAllocationRecomputes({
      organizationId: input.organizationId,
      sessionIds: input.sessionIds,
      implementationPendingSessionIds: new Set(
        input.implementationPendingSessionIds ?? []
      ),
    });
  });
}

registerSessionAllocationInvalidationEnqueuer();

export const SIBLING_EXPANSION_MAX_TARGETS = 3;

type TargetOutcomeBuckets = {
  projectionFailed: boolean;
  projected: SessionAllocationProjectionTally;
  deferredSiblingIds: string[];
  timedOutSessionIds: string[];
  timeoutPhases: Map<string, SessionAllocationTimeoutPhase>;
  clockLockedSessionIds: string[];
  ambiguousSourceSessionIds: string[];
  notReconciledSessionIds: string[];
};

function emptyTargetOutcomeBuckets(
  deferredSiblingIds: string[]
): TargetOutcomeBuckets {
  return {
    projectionFailed: false,
    projected: emptyProjectionTally(),
    deferredSiblingIds,
    timedOutSessionIds: [],
    timeoutPhases: new Map(),
    clockLockedSessionIds: [],
    ambiguousSourceSessionIds: [],
    notReconciledSessionIds: [],
  };
}

function bucketTargetOutcome(
  buckets: TargetOutcomeBuckets,
  agentSessionId: string,
  outcome: AllocationProjectionOutcome | null
): void {
  if (outcome === null) {
    buckets.deferredSiblingIds.push(agentSessionId);
    return;
  }
  tallyProjection(buckets.projected, outcome);
  if (outcome.stored) {
    return;
  }
  if (outcome.skip === AllocationProjectionSkip.NotReconciled) {
    // One branch for every refusal, split by kind rather than by whether a
    // kind is present: the refusal arm always names one.
    const refused =
      outcome.reconciliationFailureKind ===
      ReconciliationFailureKind.AmbiguousSource
        ? buckets.ambiguousSourceSessionIds
        : buckets.notReconciledSessionIds;
    refused.push(agentSessionId);
    return;
  }
  if (outcome.timedOut) {
    buckets.timedOutSessionIds.push(agentSessionId);
    if (outcome.timeoutPhase !== undefined) {
      buckets.timeoutPhases.set(agentSessionId, outcome.timeoutPhase);
    }
    return;
  }
  if (outcome.clockLocked) {
    buckets.clockLockedSessionIds.push(agentSessionId);
    return;
  }
  buckets.projectionFailed ||= outcome.skip === AllocationProjectionSkip.Failed;
}
