import {
  createDbAcquisitionBudget,
  withDbAcquisitionBudget,
} from "@repo/database/acquisition-budget";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import type { LimitFunction } from "p-limit";
import pLimit from "p-limit";
import { evaluateAttributionEvidenceForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { recomputeSessionsWithSiblings } from "./invalidate-session-allocations";
import {
  AllocationProjectionSkip,
  emptyProjectionTally,
  mergeProjectionTally,
  persistSessionAllocationProjection,
  type SessionAllocationProjectionTally,
  tallyProjection,
} from "./session-allocation-projection";
import {
  abandonSessionAllocationRecompute,
  claimDueSessionAllocationRecomputes,
  countClaimableSessionAllocationRecomputes,
  enqueueSessionAllocationRecomputes,
  parkAmbiguousSourceSessionAllocationRecomputes,
  parkTimedOutSessionAllocationRecomputes,
  readSessionAllocationRecomputeGenerations,
  releaseSessionAllocationRecomputeClaims,
  rescheduleSessionAllocationRecompute,
  SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS,
  type SessionAllocationRecomputeClaim,
  SessionAllocationRecomputeErrorCode,
  type SessionAllocationRecomputeGenerations,
  SessionAllocationRecomputeSettlement,
  type SessionAllocationRequestScope,
  settleSessionAllocationRecompute,
} from "./session-allocation-recompute-queue";
import type { SessionAllocationTimeoutPhase } from "./session-allocation-sql";

export const SessionAllocationDrainStop = {
  QueueEmpty: "queueEmpty",
  RunDeadline: "runDeadline",
} as const;
export type SessionAllocationDrainStop =
  (typeof SessionAllocationDrainStop)[keyof typeof SessionAllocationDrainStop];

export const SessionAllocationRecomputeOutcome = {
  Recomputed: "recomputed",
  Gated: "gated",
  Rescheduled: "rescheduled",
  Abandoned: "abandoned",
  Parked: "parked",
  Requeued: "requeued",
  StaleClaim: "staleClaim",
} as const;
export type SessionAllocationRecomputeOutcome =
  (typeof SessionAllocationRecomputeOutcome)[keyof typeof SessionAllocationRecomputeOutcome];

export type SessionAllocationRecomputeDrainSummary = Record<
  SessionAllocationRecomputeOutcome,
  number
> & {
  stoppedBy: SessionAllocationDrainStop;
  released: number;
  queueDepthAtStart: number;
  queueDepthAtEnd: number;
  failedOrganizations: number;
  projected: SessionAllocationProjectionTally;
  recomputeElapsedMs: number;
  slowestRecomputeElapsedMs: number;
  slowestRecomputeOrganizationId?: string;
  slowestRecomputeAgentSessionId?: string;
};

export const SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT =
  "session_allocation_recompute_abandoned" as const;

export const SESSION_ALLOCATION_RECOMPUTE_REQUEUED_EVENT =
  "session_allocation_recompute_requeued" as const;

export async function drainDueSessionAllocationRecomputes(
  input: SessionAllocationRequestScope & {
    deadline: number;
    perSessionBudgetMs: number;
    now?: () => number;
  }
): Promise<SessionAllocationRecomputeDrainSummary> {
  const now = input.now ?? Date.now;
  const summary: SessionAllocationRecomputeDrainSummary = {
    [SessionAllocationRecomputeOutcome.Recomputed]: 0,
    [SessionAllocationRecomputeOutcome.Gated]: 0,
    [SessionAllocationRecomputeOutcome.Rescheduled]: 0,
    [SessionAllocationRecomputeOutcome.Abandoned]: 0,
    [SessionAllocationRecomputeOutcome.Parked]: 0,
    [SessionAllocationRecomputeOutcome.Requeued]: 0,
    [SessionAllocationRecomputeOutcome.StaleClaim]: 0,
    failedOrganizations: 0,
    projected: emptyProjectionTally(),
    released: 0,
    stoppedBy: SessionAllocationDrainStop.QueueEmpty,
    queueDepthAtStart: 0,
    queueDepthAtEnd: 0,
    recomputeElapsedMs: 0,
    slowestRecomputeElapsedMs: 0,
  };
  const faulted = new Set<string>();
  const countClaimable = () =>
    countClaimableSessionAllocationRecomputes({
      now: new Date(now()),
      organizationId: input.organizationId,
      sessionIds: input.sessionIds,
    });
  const finish = async (
    stoppedBy: SessionAllocationDrainStop
  ): Promise<SessionAllocationRecomputeDrainSummary> => {
    summary.failedOrganizations = faulted.size;
    summary.stoppedBy = stoppedBy;
    summary.queueDepthAtEnd = await countClaimable();
    return summary;
  };
  const isPastDeadline = () => now() >= input.deadline;
  summary.queueDepthAtStart = await countClaimable();
  while (!isPastDeadline()) {
    const { claims, abandoned } = await claimDueSessionAllocationRecomputes(
      CLAIM_BATCH,
      {
        now: new Date(now()),
        organizationId: input.organizationId,
        sessionIds: input.sessionIds,
      }
    );
    for (const claim of abandoned) {
      logAbandoned(claim, SessionAllocationRecomputeErrorCode.ClaimExpired);
    }
    summary[SessionAllocationRecomputeOutcome.Abandoned] += abandoned.length;
    if (claims.length === 0 && abandoned.length === 0) {
      return await finish(SessionAllocationDrainStop.QueueEmpty);
    }
    const batch = await drainBatch(claims, isPastDeadline, (claim, limiter) =>
      drainClaimedSessionAllocationRecompute(
        claim,
        isPastDeadline,
        {
          ...claimBudget(now, input.deadline, input.perSessionBudgetMs),
          onProjectionFailed: (organizationId: string) =>
            faulted.add(organizationId),
          onProjected: (tally: SessionAllocationProjectionTally) =>
            mergeProjectionTally(summary.projected, tally),
          onRecomputed: (elapsedMs: number) => {
            summary.recomputeElapsedMs += elapsedMs;
            if (
              summary.slowestRecomputeAgentSessionId === undefined ||
              elapsedMs > summary.slowestRecomputeElapsedMs
            ) {
              summary.slowestRecomputeElapsedMs = elapsedMs;
              summary.slowestRecomputeOrganizationId = claim.organizationId;
              summary.slowestRecomputeAgentSessionId = claim.agentSessionId;
            }
          },
        },
        limiter
      )
    );
    for (const outcome of batch.outcomes) {
      summary[outcome] += 1;
    }
    if (batch.unstarted.length > 0) {
      await releaseSessionAllocationRecomputeClaims(
        batch.unstarted,
        new Date(now())
      );
      summary.released += batch.unstarted.length;
    }
    if (batch.failure !== null) {
      throw batch.failure.error;
    }
    if (batch.unstarted.length > 0) {
      return await finish(SessionAllocationDrainStop.RunDeadline);
    }
  }
  return await finish(SessionAllocationDrainStop.RunDeadline);
}

export async function drainClaimedSessionAllocationRecompute(
  claim: SessionAllocationRecomputeClaim,
  isPastDeadline: () => boolean = () => false,
  budget: SessionAllocationClaimBudget = { ownBudget: true },
  limiter?: LimitFunction
): Promise<SessionAllocationRecomputeOutcome> {
  const { ownBudget, statementDeadline, now = Date.now } = budget;
  const enabled = await evaluateAttributionEvidenceForOrganization(
    claim.organizationId
  );
  if (enabled === false) {
    return settled(
      await settleSessionAllocationRecompute(claim, new Date(now())),
      SessionAllocationRecomputeOutcome.Gated
    );
  }
  if (enabled === null) {
    return settled(
      await rescheduleSessionAllocationRecompute(
        claim,
        SessionAllocationRecomputeErrorCode.GateUnavailable,
        new Date(now())
      ),
      SessionAllocationRecomputeOutcome.Rescheduled
    );
  }
  const recomputeStartedAt = now();
  const failure = await recomputeClaim(
    claim,
    isPastDeadline,
    statementDeadline,
    ownBudget,
    limiter,
    budget.onProjected
  );
  budget.onRecomputed?.(now() - recomputeStartedAt);
  if (failure === null) {
    return settled(
      await settleSessionAllocationRecompute(claim, new Date(now())),
      SessionAllocationRecomputeOutcome.Recomputed
    );
  }
  const { errorCode, timeoutPhase } = failure;
  if (errorCode === SessionAllocationRecomputeErrorCode.ClockLockTimeout) {
    await releaseSessionAllocationRecomputeClaims([claim], new Date(now()));
    logRequeued(claim, errorCode, timeoutPhase);
    return SessionAllocationRecomputeOutcome.Requeued;
  }
  if (errorCode === SessionAllocationRecomputeErrorCode.ProjectionFailed) {
    budget.onProjectionFailed?.(claim.organizationId);
  }
  if (
    errorCode === SessionAllocationRecomputeErrorCode.StatementTimeout &&
    !ownBudget
  ) {
    await releaseSessionAllocationRecomputeClaims([claim], new Date(now()));
    logRequeued(claim, errorCode, timeoutPhase);
    return SessionAllocationRecomputeOutcome.Requeued;
  }
  // A refusal parks on the FIRST one, like a timeout and unlike a fault: the
  // kernel refused over stored inputs, so the attempt path would spend ten
  // recomputes reading the same values and then park it as `abandoned`, losing
  // the reason. AC-4 needs the row either way — a refusal that leaves none is
  // re-selected by the next fill for ever, which is what the per-organization
  // cursor used to hide.
  if (
    errorCode === SessionAllocationRecomputeErrorCode.StatementTimeout ||
    errorCode === SessionAllocationRecomputeErrorCode.AmbiguousSource ||
    errorCode === SessionAllocationRecomputeErrorCode.NotReconciled ||
    claim.attempts < SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS
  ) {
    return settled(
      await rescheduleSessionAllocationRecompute(
        claim,
        errorCode,
        new Date(now()),
        timeoutPhase
      ),
      SessionAllocationRecomputeOutcome.Rescheduled
    );
  }
  const abandoned = await abandonSessionAllocationRecompute(
    claim,
    new Date(now())
  );
  if (abandoned === SessionAllocationRecomputeSettlement.Settled) {
    logAbandoned(claim, errorCode);
  }
  return settled(abandoned, SessionAllocationRecomputeOutcome.Abandoned);
}

async function recomputeClaim(
  claim: SessionAllocationRecomputeClaim,
  isPastDeadline: () => boolean,
  statementDeadline: number | undefined,
  ownBudget: boolean,
  limiter: LimitFunction | undefined,
  onProjected: ((tally: SessionAllocationProjectionTally) => void) | undefined
): Promise<SessionAllocationRecomputeFailure | null> {
  if (claim.alone) {
    return await recomputeClaimedSessionAlone(
      claim,
      statementDeadline,
      limiter,
      onProjected
    );
  }
  let observedGenerations: SessionAllocationRecomputeGenerations = new Map();
  const outcome = await recomputeSessionsWithSiblings({
    beforeProjecting: async (targetIds) => {
      observedGenerations =
        await readSessionAllocationRecomputeGenerations(targetIds);
    },
    organizationId: claim.organizationId,
    sessionIds: new Set([claim.agentSessionId]),
    implementationPendingSessionIds: new Set(
      claim.implementationPending ? [claim.agentSessionId] : []
    ),
    isPastDeadline,
    statementDeadline,
    limiter,
  });
  onProjected?.(outcome.projected);
  if (outcome.deferredSiblingIds.length > 0) {
    await enqueueSessionAllocationRecomputes({
      organizationId: claim.organizationId,
      sessionIds: outcome.deferredSiblingIds,
      implementationPendingSessionIds: new Set(),
      alone: true,
    });
  }
  const timedOutSiblings = outcome.timedOutSessionIds.filter(
    (sessionId) => sessionId !== claim.agentSessionId
  );
  if (ownBudget) {
    await parkTimedOutSessionAllocationRecomputes({
      observedGenerations,
      organizationId: claim.organizationId,
      sessionIds: timedOutSiblings,
      timeoutPhases: outcome.timeoutPhases,
    });
  } else if (timedOutSiblings.length > 0) {
    await enqueueSessionAllocationRecomputes({
      organizationId: claim.organizationId,
      sessionIds: timedOutSiblings,
      implementationPendingSessionIds: new Set(),
      alone: true,
    });
  }
  const clockLockedSiblings = outcome.clockLockedSessionIds.filter(
    (sessionId) => sessionId !== claim.agentSessionId
  );
  if (clockLockedSiblings.length > 0) {
    await enqueueSessionAllocationRecomputes({
      organizationId: claim.organizationId,
      sessionIds: clockLockedSiblings,
      implementationPendingSessionIds: new Set(),
      alone: true,
    });
  }
  // A tied partner reached through the expansion has no claim to record the
  // refusal, so it is parked directly — and unlike a timed-out sibling this
  // does not depend on whose budget was spent: the tie is a property of the
  // two sessions, not of the time available.
  const ambiguousSiblings = outcome.ambiguousSourceSessionIds.filter(
    (sessionId) => sessionId !== claim.agentSessionId
  );
  if (ambiguousSiblings.length > 0) {
    await parkAmbiguousSourceSessionAllocationRecomputes({
      observedGenerations,
      organizationId: claim.organizationId,
      sessionIds: ambiguousSiblings,
    });
  }
  if (outcome.timedOutSessionIds.includes(claim.agentSessionId)) {
    return {
      errorCode: SessionAllocationRecomputeErrorCode.StatementTimeout,
      timeoutPhase: outcome.timeoutPhases.get(claim.agentSessionId),
    };
  }
  if (outcome.clockLockedSessionIds.includes(claim.agentSessionId)) {
    return { errorCode: SessionAllocationRecomputeErrorCode.ClockLockTimeout };
  }
  if (outcome.ambiguousSourceSessionIds.includes(claim.agentSessionId)) {
    return { errorCode: SessionAllocationRecomputeErrorCode.AmbiguousSource };
  }
  if (outcome.notReconciledSessionIds.includes(claim.agentSessionId)) {
    return { errorCode: SessionAllocationRecomputeErrorCode.NotReconciled };
  }
  if (outcome.projectionFailed) {
    return { errorCode: SessionAllocationRecomputeErrorCode.ProjectionFailed };
  }
  return outcome.siblingReadFailed
    ? { errorCode: SessionAllocationRecomputeErrorCode.SiblingReadFailed }
    : null;
}

function logAbandoned(
  claim: SessionAllocationRecomputeClaim,
  lastErrorCode: SessionAllocationRecomputeErrorCode
): void {
  log.warn(SESSION_ALLOCATION_RECOMPUTE_ABANDONED_EVENT, {
    level: "warn",
    status: "warn",
    organizationId: claim.organizationId,
    agentSessionId: claim.agentSessionId,
    attempts: claim.attempts,
    lastErrorCode,
  });
}

function logRequeued(
  claim: SessionAllocationRecomputeClaim,
  errorCode: SessionAllocationRecomputeErrorCode,
  timeoutPhase?: SessionAllocationTimeoutPhase
): void {
  log.info(SESSION_ALLOCATION_RECOMPUTE_REQUEUED_EVENT, {
    level: "info",
    status: "ok",
    organizationId: claim.organizationId,
    agentSessionId: claim.agentSessionId,
    attempts: claim.attempts,
    errorCode,
    timeoutPhase,
  });
}

function settled(
  settlement: SessionAllocationRecomputeSettlement,
  outcome: SessionAllocationRecomputeOutcome
): SessionAllocationRecomputeOutcome {
  if (settlement === SessionAllocationRecomputeSettlement.Settled) {
    return outcome;
  }
  return settlement === SessionAllocationRecomputeSettlement.Parked
    ? SessionAllocationRecomputeOutcome.Parked
    : SessionAllocationRecomputeOutcome.StaleClaim;
}

export const SESSION_ALLOCATION_DRAIN_WIDTH = 2;

const CLAIM_BATCH = SESSION_ALLOCATION_DRAIN_WIDTH * 5;

async function recomputeClaimedSessionAlone(
  claim: SessionAllocationRecomputeClaim,
  statementDeadline: number | undefined,
  limiter: LimitFunction | undefined,
  onProjected: ((tally: SessionAllocationProjectionTally) => void) | undefined
): Promise<SessionAllocationRecomputeFailure | null> {
  const project = async () =>
    await persistSessionAllocationProjection({
      organizationId: claim.organizationId,
      agentSessionId: claim.agentSessionId,
      implementationPending: claim.implementationPending,
      statementDeadline,
    });
  const outcome = await (limiter ? limiter(project) : project());
  if (onProjected) {
    const tally = emptyProjectionTally();
    tallyProjection(tally, outcome);
    onProjected(tally);
  }
  if (outcome.stored) {
    return null;
  }
  // Narrowed on the skip, not on the presence of a kind: the refusal arm
  // carries one by construction, so there is no kind-less refusal to fall
  // through to the generic branch.
  if (outcome.skip === AllocationProjectionSkip.NotReconciled) {
    return { errorCode: parkCodeForRefusal(outcome.reconciliationFailureKind) };
  }
  if (outcome.timedOut) {
    return {
      errorCode: SessionAllocationRecomputeErrorCode.StatementTimeout,
      timeoutPhase: outcome.timeoutPhase,
    };
  }
  if (outcome.clockLocked) {
    return { errorCode: SessionAllocationRecomputeErrorCode.ClockLockTimeout };
  }
  return outcome.skip === AllocationProjectionSkip.Failed
    ? { errorCode: SessionAllocationRecomputeErrorCode.ProjectionFailed }
    : null;
}

export type SessionAllocationClaimBudget = {
  onProjectionFailed?: (organizationId: string) => void;
  onProjected?: (tally: SessionAllocationProjectionTally) => void;
  onRecomputed?: (elapsedMs: number) => void;
  ownBudget: boolean;
  statementDeadline?: number;
  now?: () => number;
};

function claimBudget(
  now: () => number,
  runDeadline: number,
  perSessionBudgetMs: number
): SessionAllocationClaimBudget {
  const ownBudgetEndsAt = now() + perSessionBudgetMs;
  return {
    now,
    ownBudget: ownBudgetEndsAt <= runDeadline,
    statementDeadline: Math.min(ownBudgetEndsAt, runDeadline),
  };
}

async function drainBatch(
  claims: readonly SessionAllocationRecomputeClaim[],
  isPastDeadline: () => boolean,
  drainClaim: (
    claim: SessionAllocationRecomputeClaim,
    limiter: LimitFunction
  ) => Promise<SessionAllocationRecomputeOutcome>
): Promise<{
  outcomes: SessionAllocationRecomputeOutcome[];
  unstarted: SessionAllocationRecomputeClaim[];
  failure: { error: unknown } | null;
}> {
  const limiter = pLimit(SESSION_ALLOCATION_DRAIN_WIDTH);
  const waiting = [...claims];
  const outcomes: SessionAllocationRecomputeOutcome[] = [];
  const unstarted: SessionAllocationRecomputeClaim[] = [];
  let failure: { error: unknown } | null = null;
  const lane = async () => {
    for (let claim = waiting.shift(); claim; claim = waiting.shift()) {
      if (failure !== null || isPastDeadline()) {
        unstarted.push(claim);
        continue;
      }
      try {
        outcomes.push(await drainClaim(claim, limiter));
      } catch (error) {
        failure ??= { error };
      }
    }
  };
  await withDbAcquisitionBudget(
    async () =>
      await Promise.all(
        Array.from(
          { length: Math.min(SESSION_ALLOCATION_DRAIN_WIDTH, claims.length) },
          lane
        )
      ),
    createDbAcquisitionBudget()
  );
  return { outcomes, unstarted, failure };
}

export const AllocationRunSource = {
  RefreshCron: "refreshCron",
  RetryCron: "retryCron",
  BackfillScript: "backfillScript",
} as const;
export type AllocationRunSource =
  (typeof AllocationRunSource)[keyof typeof AllocationRunSource];

export const ALLOCATION_SESSIONS_FIRST_METRIC =
  "agent_sessions.attribution.allocation_sessions_first";

export const ALLOCATION_SESSIONS_REFRESHED_METRIC =
  "agent_sessions.attribution.allocation_sessions_refreshed";

export const ALLOCATION_SESSIONS_SKIPPED_METRIC =
  "agent_sessions.attribution.allocation_sessions_skipped";

export function emitAllocationProjectionMetrics(
  tally: SessionAllocationProjectionTally,
  source: AllocationRunSource,
  organizationId?: string
): void {
  const scope = organizationId === undefined ? {} : { organizationId };
  emitTelemetryMetric({
    metric: ALLOCATION_SESSIONS_FIRST_METRIC,
    level: "info",
    status: "ok",
    source,
    value: tally.firstAllocation,
    ...scope,
  });
  emitTelemetryMetric({
    metric: ALLOCATION_SESSIONS_REFRESHED_METRIC,
    level: "info",
    status: "ok",
    source,
    value: tally.refreshed,
    ...scope,
  });
  for (const [reason, value] of Object.entries(tally.skipped)) {
    emitTelemetryMetric({
      metric: ALLOCATION_SESSIONS_SKIPPED_METRIC,
      level: "info",
      status: "ok",
      reason,
      source,
      value,
      ...scope,
    });
  }
}

/**
 * The park code a kernel refusal earns. Shared so the sibling path and the
 * alone path cannot disagree about which code a kind parks under — they read
 * the refusal from different shapes (an id list against the whole outcome), and
 * the two orders had already drifted once.
 */
function parkCodeForRefusal(
  kind: ReconciliationFailureKind
): SessionAllocationRecomputeErrorCode {
  return kind === ReconciliationFailureKind.AmbiguousSource
    ? SessionAllocationRecomputeErrorCode.AmbiguousSource
    : SessionAllocationRecomputeErrorCode.NotReconciled;
}

type SessionAllocationRecomputeFailure = {
  errorCode: SessionAllocationRecomputeErrorCode;
  timeoutPhase?: SessionAllocationTimeoutPhase;
};
