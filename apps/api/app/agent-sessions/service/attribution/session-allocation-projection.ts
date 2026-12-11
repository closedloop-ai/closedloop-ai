import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { Prisma, withDb } from "@repo/database";
import type { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { chunksOf } from "@/lib/chunks-of";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaErrorCode,
  getPrismaRawQuerySqlState,
} from "@/lib/db-utils";
import { bindParameterChunkSize } from "../write-chunking";
import type { AllocationDayShare } from "./session-allocation-buckets";
import { SESSION_ALLOCATION_POLICY_VERSION } from "./session-allocation-inputs";
import {
  clearParkedSessionAllocationRecompute,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";
import { allocateSessionUsage } from "./session-allocation-service";
import {
  type SessionAllocationTimeoutPhase,
  sessionAllocationTimeoutPhase,
} from "./session-allocation-sql";

export const AllocationProjectionSkip = {
  NotReconciled: "not_reconciled",
  Superseded: "superseded",

  ImplementationPending: "implementation_pending",

  Failed: "failed",
} as const;
export type AllocationProjectionSkip =
  (typeof AllocationProjectionSkip)[keyof typeof AllocationProjectionSkip];

export type AllocationProjectionOutcome =
  | {
      stored: true;
      shareRows: number;
      recipientCount: number;

      firstAllocation: boolean;
    }
  | {
      stored: false;
      skip: typeof AllocationProjectionSkip.NotReconciled;
      /**
       * Which refusal the kernel gave. REQUIRED on this arm, because the one
       * production path that refuses always has it, and the caller parks every
       * refusal under a code chosen from it: an `AmbiguousSource` tie keeps its
       * own (operator ruling, Cosimo Corrigan, 2026-11-30) and the rest share
       * the generic one. A refusal with no kind used to be expressible, and a
       * mock of that unreachable shape is what let the pre-ISS-14393 behaviour
       * — settling a refusal as recomputed, so the session was selected again
       * for ever — stay green.
       *
       * The kind reaches triage on `ALLOCATION_RECONCILIATION_FAILED_METRIC`,
       * which the kernel already emits per session, so this field decides the
       * code and nothing else.
       */
      reconciliationFailureKind: ReconciliationFailureKind;
    }
  | {
      stored: false;
      skip: Exclude<
        AllocationProjectionSkip,
        typeof AllocationProjectionSkip.NotReconciled
      >;

      timedOut?: true;

      timeoutPhase?: SessionAllocationTimeoutPhase;

      clockLocked?: true;
    };

export const ALLOCATION_PROJECTION_FAILED_METRIC =
  "agent_sessions.attribution.allocation_projection_failed";

export async function persistSessionAllocationProjection(input: {
  organizationId: string;
  agentSessionId: string;
  implementationPending: boolean;
  statementDeadline?: number;
}): Promise<AllocationProjectionOutcome> {
  try {
    return await runProjection(input);
  } catch (error) {
    const timeoutPhase = sessionAllocationTimeoutPhase(error);
    const timedOut = timeoutPhase !== null;
    const clockLocked =
      !timedOut && error instanceof SessionAllocationClockLockTimeoutError;
    emitTelemetryMetric({
      metric: ALLOCATION_PROJECTION_FAILED_METRIC,
      level: "warn",
      status: "warn",
      organizationId: input.organizationId,
      agentSessionId: input.agentSessionId,
      reason: failureReason(error, { timedOut, clockLocked }),
      timeoutPhase: timeoutPhase ?? undefined,
      count: 1,
    });
    if (timeoutPhase !== null) {
      return {
        stored: false,
        skip: AllocationProjectionSkip.Failed,
        timedOut: true,
        timeoutPhase,
      };
    }
    if (clockLocked) {
      return {
        stored: false,
        skip: AllocationProjectionSkip.Failed,
        clockLocked,
      };
    }
    return { stored: false, skip: AllocationProjectionSkip.Failed };
  }
}

async function runProjection(input: {
  organizationId: string;
  agentSessionId: string;

  implementationPending: boolean;
  statementDeadline?: number;
}): Promise<AllocationProjectionOutcome> {
  const asOf = await readDatabaseClock(input.agentSessionId);
  if (input.implementationPending) {
    await discardStoredAllocation(input, asOf);
    return {
      stored: false,
      skip: AllocationProjectionSkip.ImplementationPending,
    };
  }
  const allocated = await allocateSessionUsage(
    {
      organizationId: input.organizationId,
      agentSessionId: input.agentSessionId,
    },
    input.statementDeadline
  );
  if (!allocated.ok) {
    await discardStoredAllocation(input, asOf);
    return {
      stored: false,
      skip: AllocationProjectionSkip.NotReconciled,
      reconciliationFailureKind: allocated.error.kind,
    };
  }
  const {
    allocation,
    priced,
    coverage,
    evidenceVersion,
    unitCount,
    sourceEventWindow,
    dayShares: shares,
  } = allocated.value;
  return withDb.tx(async () => {
    const upserted = await upsertAllocationRow(input, asOf, {
      measuredTokens: allocation.totalTokens,
      unattributedTokens: allocation.unattributedTokens,
      allocatedCostMicros: coverage.allocatedCostMicros,
      unattributedCostMicros: priced?.unattributedMicros ?? null,
      unpricedTokens: coverage.unpricedTokens,
      sessionCostGapMicros: coverage.sessionCostGapMicros,
      evidenceVersion,
      recipientCount: allocation.recipients.length,
      unitCount,
      sourceMinEventCreatedAt: sourceEventWindow.earliest,
      sourceMaxEventCreatedAt: sourceEventWindow.latest,
    });
    if (upserted === null) {
      return { stored: false, skip: AllocationProjectionSkip.Superseded };
    }
    await replaceShareRows(input, asOf, shares);
    await clearParkedSessionAllocationRecompute(input);
    return {
      stored: true,
      firstAllocation: upserted.inserted,
      shareRows: shares.length,
      recipientCount: allocation.recipients.length,
    };
  });
}

type AllocationRowValues = {
  measuredTokens: number;
  unattributedTokens: number;
  allocatedCostMicros: number | null;
  unattributedCostMicros: number | null;
  unpricedTokens: number;
  sessionCostGapMicros: number | null;
  evidenceVersion: number | null;
  recipientCount: number;
  unitCount: number;
  sourceMinEventCreatedAt: Date | null;
  sourceMaxEventCreatedAt: Date | null;
};

async function readDatabaseClock(agentSessionId: string): Promise<Date> {
  return await withDb.tx(async () => {
    await withDb((db) =>
      db.$executeRaw(
        Prisma.sql`SET LOCAL lock_timeout = ${Prisma.raw(
          String(ALLOCATION_CLOCK_LOCK_TIMEOUT_MS)
        )}`
      )
    );
    await lockSessionDetailRow(agentSessionId);
    const rows = await withDb((db) =>
      db.$queryRaw<{ now: Date }[]>(
        Prisma.sql`SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now`
      )
    );
    const now = rows[0]?.now;
    if (!now) {
      throw new Error("database clock read returned no row");
    }
    return now;
  });
}

async function upsertAllocationRow(
  session: { organizationId: string; agentSessionId: string },
  asOf: Date,
  values: AllocationRowValues
): Promise<{ inserted: boolean } | null> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ inserted: boolean }[]>(Prisma.sql`
        INSERT INTO agent_session_allocations (
          session_artifact_id,
          organization_id,
          measured_tokens,
          unattributed_tokens,
          allocated_cost_micros,
          unattributed_cost_micros,
          unpriced_tokens,
          session_cost_gap_micros,
          contract_version,
          policy_version,
          evidence_version,
          recipient_count,
          unit_count,
          source_min_event_created_at,
          source_max_event_created_at,
          as_of,
          created_at,
          updated_at
        )
        VALUES (
          ${session.agentSessionId}::uuid,
          ${session.organizationId}::uuid,
          ${values.measuredTokens}::bigint,
          ${values.unattributedTokens}::bigint,
          ${values.allocatedCostMicros}::bigint,
          ${values.unattributedCostMicros}::bigint,
          ${values.unpricedTokens}::bigint,
          ${values.sessionCostGapMicros}::bigint,
          ${ATTRIBUTION_CONTRACT_VERSION},
          ${SESSION_ALLOCATION_POLICY_VERSION},
          ${values.evidenceVersion},
          ${values.recipientCount},
          ${values.unitCount},
          ${values.sourceMinEventCreatedAt},
          ${values.sourceMaxEventCreatedAt},
          ${asOf},
          clock_timestamp() AT TIME ZONE 'UTC',
          clock_timestamp() AT TIME ZONE 'UTC'
        )
        ON CONFLICT (organization_id, session_artifact_id)
        DO UPDATE SET
          measured_tokens = EXCLUDED.measured_tokens,
          unattributed_tokens = EXCLUDED.unattributed_tokens,
          allocated_cost_micros = EXCLUDED.allocated_cost_micros,
          unattributed_cost_micros = EXCLUDED.unattributed_cost_micros,
          unpriced_tokens = EXCLUDED.unpriced_tokens,
          session_cost_gap_micros = EXCLUDED.session_cost_gap_micros,
          contract_version = EXCLUDED.contract_version,
          policy_version = EXCLUDED.policy_version,
          evidence_version = EXCLUDED.evidence_version,
          recipient_count = EXCLUDED.recipient_count,
          unit_count = EXCLUDED.unit_count,
          source_min_event_created_at = EXCLUDED.source_min_event_created_at,
          source_max_event_created_at = EXCLUDED.source_max_event_created_at,
          as_of = EXCLUDED.as_of,
          updated_at = EXCLUDED.updated_at
        WHERE agent_session_allocations.as_of <= EXCLUDED.as_of
          AND agent_session_allocations.organization_id = EXCLUDED.organization_id
        RETURNING (xmax = 0) AS "inserted"
      `)
  );
  return rows[0] ?? null;
}

async function replaceShareRows(
  session: { organizationId: string; agentSessionId: string },
  asOf: Date,
  shares: readonly AllocationDayShare[]
): Promise<void> {
  await withDb((db) =>
    db.agentSessionAllocationShare.deleteMany({
      where: {
        organizationId: session.organizationId,
        sessionArtifactId: session.agentSessionId,
      },
    })
  );
  const chunkSize = bindParameterChunkSize(
    SHARE_BIND_PARAMETERS_PER_ROW,
    SHARE_FIXED_BIND_PARAMETERS
  );
  for (const chunk of chunksOf([...shares], chunkSize)) {
    await withDb((db) =>
      db.agentSessionAllocationShare.createMany({
        data: chunk.map((share) => ({
          organizationId: session.organizationId,
          sessionArtifactId: session.agentSessionId,
          recipientArtifactId: share.recipientKey,
          bucketStart: share.bucketStart,
          provenTokens: BigInt(share.provenTokens),
          estimatedTokens: BigInt(share.estimatedTokens),
          provenCostMicros:
            share.provenCostMicros === null
              ? null
              : BigInt(share.provenCostMicros),
          estimatedCostMicros:
            share.estimatedCostMicros === null
              ? null
              : BigInt(share.estimatedCostMicros),
          asOf,
        })),
      })
    );
  }
}

const SHARE_BIND_PARAMETERS_PER_ROW = 12;

const SHARE_FIXED_BIND_PARAMETERS = 0;

async function discardStoredAllocation(
  session: {
    organizationId: string;
    agentSessionId: string;
  },
  asOf: Date
): Promise<void> {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DELETE FROM agent_session_allocations
      WHERE organization_id = ${session.organizationId}::uuid
        AND session_artifact_id = ${session.agentSessionId}::uuid
        AND as_of <= ${asOf}
    `)
  );
}

function failureReason(
  error: unknown,
  classified: { timedOut: boolean; clockLocked: boolean }
): string {
  if (classified.timedOut) {
    return SessionAllocationRecomputeErrorCode.StatementTimeout;
  }
  if (classified.clockLocked) {
    return SessionAllocationRecomputeErrorCode.ClockLockTimeout;
  }
  if (!(error instanceof Error)) {
    return "unknown";
  }

  const codes = new Set(
    [
      getPrismaErrorCode(error),
      getPrismaDriverAdapterSqlState(error) ?? getPrismaRawQuerySqlState(error),
    ].filter((code) => code !== undefined)
  );
  return [error.name, ...codes].join(":");
}

export const ALLOCATION_CLOCK_LOCK_TIMEOUT_MS = 5000;

const LOCK_NOT_AVAILABLE_SQLSTATE = "55P03";

export class SessionAllocationClockLockTimeoutError extends Error {
  override name = "SessionAllocationClockLockTimeoutError";
}

async function lockSessionDetailRow(agentSessionId: string): Promise<void> {
  try {
    await withDb((db) =>
      db.$queryRaw(Prisma.sql`
        SELECT 1 FROM session_detail
        WHERE artifact_id = ${agentSessionId}::uuid
        FOR SHARE
      `)
    );
  } catch (error) {
    if (getPrismaRawQuerySqlState(error) !== LOCK_NOT_AVAILABLE_SQLSTATE) {
      throw error;
    }
    throw new SessionAllocationClockLockTimeoutError(
      "clock read did not get the session row's share lock in time",
      { cause: error }
    );
  }
}

export type SessionAllocationProjectionTally = {
  firstAllocation: number;

  refreshed: number;

  skipped: Record<AllocationProjectionSkip, number>;
};

export function emptyProjectionTally(): SessionAllocationProjectionTally {
  return {
    firstAllocation: 0,
    refreshed: 0,
    skipped: {
      [AllocationProjectionSkip.NotReconciled]: 0,
      [AllocationProjectionSkip.Superseded]: 0,
      [AllocationProjectionSkip.ImplementationPending]: 0,
      [AllocationProjectionSkip.Failed]: 0,
    },
  };
}

export function tallyProjection(
  tally: SessionAllocationProjectionTally,
  outcome: AllocationProjectionOutcome
): void {
  if (!outcome.stored) {
    tally.skipped[outcome.skip] += 1;
    return;
  }
  if (outcome.firstAllocation) {
    tally.firstAllocation += 1;
    return;
  }
  tally.refreshed += 1;
}

export function mergeProjectionTally(
  into: SessionAllocationProjectionTally,
  from: SessionAllocationProjectionTally
): void {
  into.firstAllocation += from.firstAllocation;
  into.refreshed += from.refreshed;
  for (const reason of Object.keys(
    from.skipped
  ) as AllocationProjectionSkip[]) {
    into.skipped[reason] += from.skipped[reason];
  }
}
