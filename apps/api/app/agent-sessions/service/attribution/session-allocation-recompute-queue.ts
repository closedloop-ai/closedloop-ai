import { Prisma, withDb } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import type { SessionAllocationTimeoutPhase } from "./session-allocation-sql";

export type SessionAllocationRecomputeClaim = {
  agentSessionId: string;
  organizationId: string;

  requestId: string;
  implementationPending: boolean;

  attempts: number;
  claimGeneration: number;

  alone: boolean;
};

export type SessionAllocationRecomputeClaimBatch = {
  claims: SessionAllocationRecomputeClaim[];

  abandoned: SessionAllocationRecomputeClaim[];
};

export const SessionAllocationRecomputeSettlement = {
  Settled: "settled",
  StaleClaim: "stale_claim",
  /**
   * An abandonment found the request already parked, under any reason, and
   * kept it: relabelling a sibling's `ambiguous_source` park as `abandoned`
   * would lose why it waits. An abandonment that parks the request ITSELF
   * settles {@link Settled}, so the drain still logs it.
   */
  Parked: "parked",
} as const;
export type SessionAllocationRecomputeSettlement =
  (typeof SessionAllocationRecomputeSettlement)[keyof typeof SessionAllocationRecomputeSettlement];

export const SessionAllocationRecomputeErrorCode = {
  ClaimExpired: "claim_expired",
  GateUnavailable: "gate_unavailable",
  ProjectionFailed: "projection_failed",
  SiblingReadFailed: "sibling_read_failed",

  StatementTimeout: "statement_timeout",

  ClockLockTimeout: "clock_lock_timeout",
  /**
   * ISS-14550: the attempt limit was reached. The request is PARKED rather
   * than deleted — Cosimo Corrigan, 2026-11-20: "After 10 failed attempts, the
   * row should be parked, not deleted" — because deleting it is what left a
   * session with no stored allocation and nothing owed, which only
   * ISS-13133's sweep ever revisited.
   *
   * Unlike a {@link StatementTimeout} park it is NOT released on a schedule:
   * ten attempts have already failed, so a release that costs one more proves
   * nothing. Same operator, same day: "They have already failed 10 times.
   * They should wait for a human."
   *
   * A new enqueue for the session does release it
   * ({@link enqueueSessionAllocationRecomputes}; Perrin Upcott, 2026-11-24, on
   * #10142; operator ruling, Cosimo Corrigan, 2026-12-02: "Restore the enqueue
   * release for abandoned and not_reconciled"): the park records that the OLD
   * inputs failed ten times, and keeping it over a write would swallow every
   * later invalidation.
   */
  Abandoned: "abandoned",
  /**
   * The kernel refused the session because its usage is tied with another of
   * the owner's sessions and neither started earlier
   * (`ReconciliationFailureKind.AmbiguousSource`). Operator ruling, Cosimo
   * Corrigan, 2026-11-30: "If a session is refused due to AmbiguousSource, it
   * should be parked with the reason AmbiguousSource."
   *
   * Parked on the FIRST refusal rather than after the attempt limit, so the
   * row keeps this reason instead of decaying to {@link Abandoned}: the tie is
   * deterministic, so ten more attempts read the same two `started_at` values
   * and refuse again. Nothing releases it for the same reason — not a schedule
   * and not a later enqueue (operator ruling, Cosimo Corrigan, 2026-12-01: "There
   * is no reason to release the AmbiguousSource rows because they will never
   * recover.") — so it waits for ISS-14549 to derive which tied session is the
   * copy, or for a human.
   *
   * Measured 2026-11-30: 254 of the fleet's 280 unallocated sessions in active
   * organizations are this refusal, and before this code existed each one was
   * recomputed and refused on every pass, for ever.
   */
  AmbiguousSource: "ambiguous_source",
  /**
   * The kernel refused the session for a deterministic reason that is not an
   * ambiguous tie — the other seven `ReconciliationFailureKind` values. The
   * generic family to {@link AmbiguousSource}'s specialization, so a kind that
   * gains its own code stops landing here. This column carries one value, and
   * WHICH kind refused is already on `ALLOCATION_RECONCILIATION_FAILED_METRIC`
   * against the same session and organization, so triage reads the park here and
   * the kind there rather than this park emitting a second time.
   *
   * It exists because AC-4's convergence rests on the selection excluding a
   * refused session, and only an ambiguous tie parked: every other refusal
   * returned no error code, so the drain settled it as Recomputed, DELETED the
   * request, and left a session the projection had just discarded — stale, with
   * no row to exclude it. The fill re-selected it on the next pass, six times
   * an hour, for ever, and the fleet-wide selection removed the per-organization
   * cursor that used to advance past it. Parked on the first refusal for the
   * reason {@link AmbiguousSource} gives.
   *
   * Not released on a schedule, but a new enqueue releases it as it does
   * {@link Abandoned} (operator ruling, Cosimo Corrigan, 2026-12-02: "Restore the
   * enqueue release for abandoned and not_reconciled"): some of these kinds, such
   * as `unknown_recipient`, wait on evidence a writer adds later, and that
   * writer's enqueue is what brings it.
   */
  NotReconciled: "not_reconciled",
} as const;
export type SessionAllocationRecomputeErrorCode =
  (typeof SessionAllocationRecomputeErrorCode)[keyof typeof SessionAllocationRecomputeErrorCode];

/**
 * Asks for the named sessions' stored allocations to be recomputed, in one
 * statement for the organization. A session already waiting takes the newer
 * `implementationPending` (the writer that ran last saw the latest evidence)
 * and keeps its backoff and its attempts, including one parked as
 * {@link SessionAllocationRecomputeErrorCode.StatementTimeout} or
 * {@link SessionAllocationRecomputeErrorCode.AmbiguousSource}, which stays
 * parked. One parked as {@link SessionAllocationRecomputeErrorCode.Abandoned}
 * or {@link SessionAllocationRecomputeErrorCode.NotReconciled} is replaced as
 * if the row were absent: a fresh `request_id`, no attempts, due now, no error
 * code ({@link ENQUEUE_RELEASED_ERROR_CODES}). A
 * claim past its lease belongs to a
 * drain that died, and is recorded as
 * {@link SessionAllocationRecomputeErrorCode.ClaimExpired}. The generation
 * moves on, so a drain already holding the session settles stale and it is
 * drained again against the newer inputs. The fenced claim's attempt stands
 * until that claim settles: a failed one keeps it, so a session re-enqueued
 * during every attempt still reaches the attempt limit, and one that did not
 * fail gives it back (ISS-14098). A session that is not the organization's is
 * skipped rather than failing the statement on its foreign key.
 *
 * `alone` asks for the sessions to be projected without their identity-sharing
 * siblings (ISS-14145), for a sibling a pass deferred: its group was projected
 * or enqueued in that pass, so expanding it again only re-defers the others.
 *
 * Rows are written in session id order so two concurrent enqueues naming
 * overlapping sessions take their row locks in the same order.
 */
export async function enqueueSessionAllocationRecomputes(
  input: {
    organizationId: string;
    sessionIds: readonly string[];
    implementationPendingSessionIds: ReadonlySet<string>;
    alone?: boolean;
  },
  now = new Date()
): Promise<number> {
  const sessionIds = [...new Set(input.sessionIds)];
  if (sessionIds.length === 0) {
    return 0;
  }
  const pending = sessionIds.map((id) =>
    input.implementationPendingSessionIds.has(id)
  );
  const requestIds = sessionIds.map(() => uuidv7());
  const alone = input.alone ?? false;
  const staleClaimBefore = new Date(
    now.getTime() - SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS
  );
  return await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO session_allocation_recompute_requests (
        session_artifact_id, request_id, organization_id, implementation_pending,
        recompute_alone, next_attempt_at, created_at, updated_at
      )
      SELECT named.session_id, named.request_id, session.organization_id,
        named.pending, ${alone}, ${now}, ${now}, ${now}
      FROM unnest(
        CAST(${sessionIds} AS UUID[]),
        CAST(${requestIds} AS UUID[]),
        CAST(${pending} AS BOOLEAN[])
      ) AS named(session_id, request_id, pending)
      JOIN session_detail session ON session.artifact_id = named.session_id
      WHERE session.organization_id = CAST(${input.organizationId} AS UUID)
      ORDER BY named.session_id
      ON CONFLICT (session_artifact_id) DO UPDATE SET
        -- A drain that outlived its lease can still hold the released
        -- request; under the old id its late abandon would park the new one.
        request_id = CASE
          WHEN ${ENQUEUE_RELEASED_REQUEST_SQL} THEN EXCLUDED.request_id
          ELSE session_allocation_recompute_requests.request_id
        END,
        attempts = CASE
          WHEN ${ENQUEUE_RELEASED_REQUEST_SQL} THEN 0
          ELSE session_allocation_recompute_requests.attempts
        END,
        next_attempt_at = CASE
          WHEN ${ENQUEUE_RELEASED_REQUEST_SQL} THEN EXCLUDED.next_attempt_at
          ELSE session_allocation_recompute_requests.next_attempt_at
        END,
        implementation_pending = EXCLUDED.implementation_pending,
        -- Expanding projects the session too, so a request that expands keeps
        -- expanding whichever enqueue lands on it: a writer's clears the
        -- marker, and a deferred sibling's never sets it on a writer's row.
        recompute_alone = session_allocation_recompute_requests.recompute_alone
          AND EXCLUDED.recompute_alone,
        last_error_code = CASE
          WHEN ${ENQUEUE_RELEASED_REQUEST_SQL} THEN NULL
          WHEN session_allocation_recompute_requests.claimed_at <= ${staleClaimBefore}
            THEN ${SessionAllocationRecomputeErrorCode.ClaimExpired}
          ELSE session_allocation_recompute_requests.last_error_code
        END,
        claimed_at = NULL,
        claim_generation = session_allocation_recompute_requests.claim_generation + 1,
        updated_at = ${now}
    `)
  );
}

export async function claimDueSessionAllocationRecomputes(
  limit: number,
  options: SessionAllocationRequestScope & { now?: Date } = {}
): Promise<SessionAllocationRecomputeClaimBatch> {
  const now = options.now ?? new Date();
  const staleClaimBefore = new Date(
    now.getTime() - SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS
  );
  const boundedLimit = Math.min(
    SESSION_ALLOCATION_RECOMPUTE_MAX_CLAIM_BATCH,
    Math.max(1, limit)
  );
  const scopeFilter = requestScopeSql(options);
  const rows = await withDb((db) =>
    db.$queryRaw<(SessionAllocationRecomputeClaim & { abandoned: boolean })[]>(
      Prisma.sql`
      WITH candidate AS (
        SELECT requests.session_artifact_id, requests.claim_generation,
          requests.claimed_at IS NOT NULL
            AND requests.claimed_at <= ${staleClaimBefore} AS lease_expired,
          requests.claimed_at IS NOT NULL
            AND requests.claimed_at <= ${staleClaimBefore}
            AND requests.attempts >= ${SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS}
            AS exhausted
        FROM session_allocation_recompute_requests requests
        WHERE (
            (requests.claimed_at IS NULL AND requests.next_attempt_at <= ${now})
            OR requests.claimed_at <= ${staleClaimBefore}
          )
          AND ${UNPARKED_REQUEST_SQL}
          ${scopeFilter}
        ORDER BY requests.next_attempt_at ASC, requests.session_artifact_id ASC
        LIMIT ${boundedLimit}
        FOR UPDATE OF requests SKIP LOCKED
      ),
      abandoned AS (
        UPDATE session_allocation_recompute_requests requests
        SET last_error_code = ${SessionAllocationRecomputeErrorCode.Abandoned},
            claimed_at = NULL,
            claim_generation = requests.claim_generation + 1,
            updated_at = ${now}
        FROM candidate
        WHERE requests.session_artifact_id = candidate.session_artifact_id
          AND requests.claim_generation = candidate.claim_generation
          AND candidate.exhausted
        RETURNING requests.*
      ),
      claimed AS (
        UPDATE session_allocation_recompute_requests requests
        SET attempts = requests.attempts + 1,
            claimed_at = ${now},
            claim_generation = requests.claim_generation + 1,
            last_error_code = CASE
              WHEN candidate.lease_expired
                THEN ${SessionAllocationRecomputeErrorCode.ClaimExpired}
              ELSE requests.last_error_code
            END,
            updated_at = ${now}
        FROM candidate
        WHERE requests.session_artifact_id = candidate.session_artifact_id
          AND requests.claim_generation = candidate.claim_generation
          AND NOT candidate.exhausted
        RETURNING requests.*
      )
      SELECT
        session_artifact_id AS "agentSessionId",
        organization_id AS "organizationId",
        request_id AS "requestId",
        implementation_pending AS "implementationPending",
        attempts,
        claim_generation AS "claimGeneration",
        recompute_alone AS "alone",
        abandoned
      FROM (
        SELECT claimed.*, false AS abandoned FROM claimed
        UNION ALL
        SELECT abandoned.*, true AS abandoned FROM abandoned
      ) settled_candidates
      ORDER BY next_attempt_at ASC, session_artifact_id ASC
    `
    )
  );
  const batch: SessionAllocationRecomputeClaimBatch = {
    claims: [],
    abandoned: [],
  };
  for (const { abandoned, ...claim } of rows) {
    (abandoned ? batch.abandoned : batch.claims).push(claim);
  }
  return batch;
}

export async function settleSessionAllocationRecompute(
  claim: SessionAllocationRecomputeClaim,
  now = new Date()
): Promise<SessionAllocationRecomputeSettlement> {
  const count = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DELETE FROM session_allocation_recompute_requests
      WHERE session_artifact_id = CAST(${claim.agentSessionId} AS UUID)
        AND request_id = CAST(${claim.requestId} AS UUID)
        AND claim_generation = ${claim.claimGeneration}
    `)
  );
  const settlement = settlementOf(count);
  if (settlement === SessionAllocationRecomputeSettlement.StaleClaim) {
    await settleFencedClaim(claim, now, { refundAttempt: true });
  }
  return settlement;
}

export async function rescheduleSessionAllocationRecompute(
  claim: SessionAllocationRecomputeClaim,
  errorCode: SessionAllocationRecomputeErrorCode,
  now = new Date(),
  timeoutPhase?: SessionAllocationTimeoutPhase
): Promise<SessionAllocationRecomputeSettlement> {
  const nextAttemptAt = new Date(
    now.getTime() + sessionAllocationRecomputeBackoffMs(claim.attempts)
  );
  const refund =
    errorCode === SessionAllocationRecomputeErrorCode.GateUnavailable ? 1 : 0;
  const count = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE session_allocation_recompute_requests
      SET claimed_at = NULL,
          attempts = GREATEST(attempts - ${refund}, 0),
          next_attempt_at = ${nextAttemptAt},
          last_error_code = ${errorCode},
          last_timeout_phase = ${timeoutPhase ?? null},
          updated_at = ${now}
      WHERE session_artifact_id = CAST(${claim.agentSessionId} AS UUID)
        AND request_id = CAST(${claim.requestId} AS UUID)
        AND claim_generation = ${claim.claimGeneration}
    `)
  );
  const settlement = settlementOf(count);
  if (settlement === SessionAllocationRecomputeSettlement.StaleClaim) {
    await settleFencedClaim(claim, now, { refundAttempt: refund === 1 });
  }
  return settlement;
}

export async function releaseSessionAllocationRecomputeClaims(
  claims: readonly SessionAllocationRecomputeClaim[],
  now = new Date()
): Promise<number> {
  if (claims.length === 0) {
    return 0;
  }
  const exactClaims = Prisma.join(
    claims.map(
      (claim) =>
        Prisma.sql`(CAST(${claim.agentSessionId} AS UUID), CAST(${claim.requestId} AS UUID), ${claim.claimGeneration})`
    )
  );
  const released = await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE session_allocation_recompute_requests
      SET claimed_at = NULL,
          attempts = GREATEST(attempts - 1, 0),
          next_attempt_at = ${now},
          updated_at = ${now}
      WHERE (session_artifact_id, request_id, claim_generation) IN (${exactClaims})
    `)
  );
  if (released < claims.length) {
    await Promise.all(
      claims.map((claim) =>
        settleFencedClaim(claim, now, { refundAttempt: true })
      )
    );
  }
  return released;
}

export function sessionAllocationRecomputeBackoffMs(attempts: number): number {
  return Math.min(
    SESSION_ALLOCATION_RECOMPUTE_MAX_BACKOFF_MS,
    SESSION_ALLOCATION_RECOMPUTE_BASE_BACKOFF_MS * 2 ** Math.max(0, attempts)
  );
}

function settlementOf(count: number): SessionAllocationRecomputeSettlement {
  return count === 1
    ? SessionAllocationRecomputeSettlement.Settled
    : SessionAllocationRecomputeSettlement.StaleClaim;
}

export const SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS = 10;
export const SESSION_ALLOCATION_RECOMPUTE_BASE_BACKOFF_MS = 60_000;
export const SESSION_ALLOCATION_RECOMPUTE_MAX_BACKOFF_MS = 3_600_000;

export const SESSION_ALLOCATION_RECOMPUTE_CLAIM_LEASE_MS = 15 * 60_000;
export const SESSION_ALLOCATION_RECOMPUTE_MAX_CLAIM_BATCH = 100;

export async function parkTimedOutSessionAllocationRecomputes(
  input: {
    organizationId: string;
    sessionIds: readonly string[];
    observedGenerations: SessionAllocationRecomputeGenerations;
    timeoutPhases?: ReadonlyMap<string, SessionAllocationTimeoutPhase>;
  },
  now = new Date()
): Promise<number> {
  return await parkSessionAllocationRecomputes(
    input,
    SessionAllocationRecomputeErrorCode.StatementTimeout,
    now
  );
}

/**
 * The same park for a session the kernel refused as
 * {@link SessionAllocationRecomputeErrorCode.AmbiguousSource}, which has no
 * claim of its own to record it: the tied partner reached through a claimed
 * session's sibling expansion. Ambiguity is symmetric, so a tie that parks the
 * claimed session parks its partner in the same pass rather than waiting for
 * the partner's own turn to refuse.
 */
export async function parkAmbiguousSourceSessionAllocationRecomputes(
  input: {
    organizationId: string;
    sessionIds: readonly string[];
    observedGenerations: SessionAllocationRecomputeGenerations;
  },
  now = new Date()
): Promise<number> {
  return await parkSessionAllocationRecomputes(
    input,
    SessionAllocationRecomputeErrorCode.AmbiguousSource,
    now
  );
}

/**
 * Parks sessions that have no claim of their own — the siblings a claimed
 * session's expansion reached. The claimed session itself parks through
 * {@link rescheduleSessionAllocationRecompute}, which fences on its claim, so
 * this is the only unclaimed park and it fences on the generation the caller
 * read before projecting instead. A writer's enqueue moves the generation in
 * the same transaction as the evidence it invalidates, so a request that moved
 * since the read may carry inputs the projection never saw, and parking it
 * would swallow that invalidation for good. `updated_at` cannot stand in: the
 * enqueue stamps it when called, not when its transaction commits. A session
 * that had no request at the read is parked only if it still has none.
 *
 * It also declines a row that is ALREADY parked, so a scheduled-release
 * {@link SessionAllocationRecomputeErrorCode.StatementTimeout} or an
 * enqueue-released park is not relabelled into a reason nothing releases. Every skip costs one recompute on a later
 * pass, where the row reaches the same park through its own claim.
 */
async function parkSessionAllocationRecomputes(
  input: {
    organizationId: string;
    sessionIds: readonly string[];
    observedGenerations: SessionAllocationRecomputeGenerations;
    timeoutPhases?: ReadonlyMap<string, SessionAllocationTimeoutPhase>;
  },
  errorCode: SessionAllocationRecomputeErrorCode,
  now: Date
): Promise<number> {
  const sessionIds = [...new Set(input.sessionIds)];
  if (sessionIds.length === 0) {
    return 0;
  }
  const requestIds = sessionIds.map(() => uuidv7());
  const generations = sessionIds.map(
    (id) => input.observedGenerations.get(id) ?? null
  );
  const phases = sessionIds.map((id) => input.timeoutPhases?.get(id) ?? null);
  const [row] = await withDb((db) =>
    db.$queryRaw<{ parked: number }[]>(Prisma.sql`
      WITH named AS (
        SELECT named.session_id, named.request_id, named.generation,
               named.timeout_phase
        FROM unnest(
          CAST(${sessionIds} AS UUID[]),
          CAST(${requestIds} AS UUID[]),
          CAST(${generations} AS INTEGER[]),
          CAST(${phases} AS VARCHAR[])
        ) AS named(session_id, request_id, generation, timeout_phase)
      ),
      unmoved AS (
        SELECT requests.session_artifact_id, named.timeout_phase
        FROM session_allocation_recompute_requests requests
        JOIN named ON named.session_id = requests.session_artifact_id
        WHERE requests.organization_id = CAST(${input.organizationId} AS UUID)
          AND requests.claim_generation = named.generation
          AND ${UNPARKED_REQUEST_SQL}
        ORDER BY requests.session_artifact_id
        FOR UPDATE OF requests
      ),
      updated AS (
        UPDATE session_allocation_recompute_requests requests
        SET last_error_code = ${errorCode},
            last_timeout_phase = unmoved.timeout_phase,
            claimed_at = NULL,
            claim_generation = requests.claim_generation + 1,
            updated_at = ${now}
        FROM unmoved
        WHERE requests.session_artifact_id = unmoved.session_artifact_id
        RETURNING 1
      ),
      inserted AS (
        INSERT INTO session_allocation_recompute_requests (
          session_artifact_id, request_id, organization_id, next_attempt_at,
          last_error_code, last_timeout_phase, created_at, updated_at
        )
        SELECT named.session_id, named.request_id, session.organization_id,
          ${now}, ${errorCode}, named.timeout_phase, ${now}, ${now}
        FROM named
        JOIN session_detail session ON session.artifact_id = named.session_id
        WHERE named.generation IS NULL
          AND session.organization_id = CAST(${input.organizationId} AS UUID)
        ORDER BY named.session_id
        ON CONFLICT (session_artifact_id) DO NOTHING
        RETURNING 1
      )
      SELECT ((SELECT count(*) FROM updated) + (SELECT count(*) FROM inserted))::int
        AS parked
    `)
  );
  return row?.parked ?? 0;
}

/**
 * ISS-13747: deletes the session's `statement_timeout` park, if it has one,
 * once its allocation has stored, so the queue takes the session again (Perrin
 * Upcott, 2026-11-11: "a successful store clears the parked mark, so the
 * queue picks that session up again"). A sibling expansion stores sessions
 * whatever their queue state, so deleting an `ambiguous_source` park here
 * would let the next enqueue revive what only a human may; `abandoned` and
 * `not_reconciled` wait for that enqueue instead. A request that is not
 * parked is left to its claim. Runs on the caller's transaction when there is one.
 */
export async function clearParkedSessionAllocationRecompute(input: {
  organizationId: string;
  agentSessionId: string;
}): Promise<number> {
  return await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      DELETE FROM session_allocation_recompute_requests requests
      WHERE requests.session_artifact_id = CAST(${input.agentSessionId} AS UUID)
        AND requests.organization_id = CAST(${input.organizationId} AS UUID)
        AND requests.last_error_code = ${SessionAllocationRecomputeErrorCode.StatementTimeout}
    `)
  );
}

/**
 * PARKS the claim's request after its attempt at
 * {@link SESSION_ALLOCATION_RECOMPUTE_MAX_ATTEMPTS} failed, under
 * {@link SessionAllocationRecomputeErrorCode.Abandoned}. It used to delete the
 * row, which is what left a session holding no allocation with nothing owed —
 * reachable only by ISS-13133's sweep, which ISS-14550 retires. The row now
 * waits for a human instead (Cosimo Corrigan, 2026-11-20).
 *
 * Still settles {@link SessionAllocationRecomputeSettlement.Settled} when it
 * parks, because that is what makes the drain log the abandonment: the signal
 * a human acts on. `Parked` stays reserved for finding the request already
 * parked, under any of the {@link PARKING_ERROR_CODES}, and leaving it.
 *
 * The write matches the request, not the claim's generation: a write that
 * re-enqueued the session during that attempt folded into the same request,
 * and fencing on the generation would let a session re-enqueued during every
 * attempt retry without bound (ISS-14098).
 */
export async function abandonSessionAllocationRecompute(
  claim: SessionAllocationRecomputeClaim,
  now = new Date()
): Promise<SessionAllocationRecomputeSettlement> {
  const [result] = await withDb((db) =>
    db.$queryRaw<{ abandoned: boolean; parked: boolean }[]>(Prisma.sql`
      WITH abandoned AS (
        UPDATE session_allocation_recompute_requests requests
        SET last_error_code = ${SessionAllocationRecomputeErrorCode.Abandoned},
            claimed_at = NULL,
            claim_generation = requests.claim_generation + 1,
            updated_at = ${now}
        WHERE requests.session_artifact_id = CAST(${claim.agentSessionId} AS UUID)
          AND requests.request_id = CAST(${claim.requestId} AS UUID)
          AND ${UNPARKED_REQUEST_SQL}
        RETURNING 1
      )
      SELECT EXISTS (SELECT 1 FROM abandoned) AS abandoned,
        EXISTS (
          SELECT 1 FROM session_allocation_recompute_requests requests
          WHERE requests.session_artifact_id = CAST(${claim.agentSessionId} AS UUID)
            AND requests.request_id = CAST(${claim.requestId} AS UUID)
            AND ${PARKED_REQUEST_SQL}
        ) AS parked
    `)
  );
  if (result?.abandoned) {
    return SessionAllocationRecomputeSettlement.Settled;
  }
  return result?.parked
    ? SessionAllocationRecomputeSettlement.Parked
    : SessionAllocationRecomputeSettlement.StaleClaim;
}

async function settleFencedClaim(
  claim: SessionAllocationRecomputeClaim,
  now: Date,
  options: { refundAttempt: boolean }
): Promise<void> {
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE session_allocation_recompute_requests
      SET attempts = GREATEST(attempts - ${options.refundAttempt ? 1 : 0}, 0),
          next_attempt_at = GREATEST(next_attempt_at, ${now}),
          updated_at = ${now}
      WHERE session_artifact_id = CAST(${claim.agentSessionId} AS UUID)
        AND request_id = CAST(${claim.requestId} AS UUID)
        AND claim_generation > ${claim.claimGeneration}
    `)
  );
}

export async function releaseParkedSessionAllocationRecomputes(
  input: { limit: number; organizationId?: string },
  now = new Date()
): Promise<string[]> {
  const organizationFilter =
    input.organizationId === undefined
      ? Prisma.empty
      : Prisma.sql`AND requests.organization_id = CAST(${input.organizationId} AS UUID)`;
  const rows = await withDb((db) =>
    db.$queryRaw<{ sessionArtifactId: string }[]>(Prisma.sql`
      WITH parked AS (
        SELECT requests.session_artifact_id
        FROM session_allocation_recompute_requests requests
        WHERE requests.last_error_code = ${SessionAllocationRecomputeErrorCode.StatementTimeout}
          AND requests.claimed_at IS NULL
          ${organizationFilter}
        ORDER BY requests.next_attempt_at ASC, requests.session_artifact_id ASC
        LIMIT ${Math.max(1, Math.trunc(input.limit))}
        FOR UPDATE OF requests SKIP LOCKED
      )
      UPDATE session_allocation_recompute_requests requests
      SET last_error_code = NULL,
          last_timeout_phase = NULL,
          next_attempt_at = ${now},
          updated_at = ${now}
      FROM parked
      WHERE requests.session_artifact_id = parked.session_artifact_id
      RETURNING requests.session_artifact_id::text AS "sessionArtifactId"
    `)
  );
  return rows.map((row) => row.sessionArtifactId);
}

export type ParkedSessionAllocationCensus = {
  /** Every parked request, under any of the {@link PARKING_ERROR_CODES}. */
  total: number;
  /**
   * Parked on `statement_timeout`, which
   * {@link releaseParkedSessionAllocationRecomputes} can return to the queue.
   * The only reason anything returns automatically.
   */
  releasable: number;
  /**
   * Parked on anything but `statement_timeout` — `abandoned`, `ambiguous_source`
   * and `not_reconciled`. No schedule releases these: the number falls when a
   * human acts or, for `abandoned` and `not_reconciled`, when a new enqueue
   * names the session.
   *
   * The COMPLEMENT of `releasable` rather than a list of codes, so a park
   * reason added later cannot fall out of both counts and leave `total`
   * unaccounted for — the gap the retry route reads as a defect.
   */
  awaitingHuman: number;
};

/**
 * The parked population under every reason, which are not the same wait.
 * ISS-14326 AC-8's `statement_timeout` park waits for
 * {@link releaseParkedSessionAllocationRecomputes}. No schedule releases the
 * other three: `ambiguous_source` waits for a human, and `abandoned` and
 * `not_reconciled` for a human or the session's next enqueue.
 *
 * Returning the split rather than one number is load-bearing for the retry
 * route, not presentation. Its AC-8 guard reads "is there parked work to
 * retry", and a total answers "is there parked work" — so a fleet whose only
 * parked rows await a human passed the guard, released nothing, and spent an
 * invocation draining ordinary work under the retry route's per-session
 * budget, every hour, for as long as those rows sat there. The guard
 * wants {@link ParkedSessionAllocationCensus.releasable}.
 *
 * One statement over one predicate, because these are rows of one table
 * separated by `last_error_code` and this runs on every retry invocation.
 */
export async function countParkedSessionAllocationRecomputes(): Promise<ParkedSessionAllocationCensus> {
  const [row] = await withDb((db) =>
    db.$queryRaw<
      { total: number; releasable: number; awaitingHuman: number }[]
    >(
      Prisma.sql`
        SELECT count(*)::int AS total,
               count(*) FILTER (
                 WHERE requests.last_error_code = ${SessionAllocationRecomputeErrorCode.StatementTimeout}
               )::int AS releasable,
               count(*) FILTER (
                 WHERE requests.last_error_code IS DISTINCT FROM ${SessionAllocationRecomputeErrorCode.StatementTimeout}
               )::int AS "awaitingHuman"
        FROM session_allocation_recompute_requests requests
        WHERE ${PARKED_REQUEST_SQL}
      `
    )
  );
  return {
    total: row?.total ?? 0,
    releasable: row?.releasable ?? 0,
    awaitingHuman: row?.awaitingHuman ?? 0,
  };
}

/**
 * ISS-14326 AC-8: requests the ordinary drain could claim right now.
 *
 * The parked-retry route reports this and never gates on it (operator ruling,
 * Cosimo Corrigan, 2026-11-17: "Give the retry its slot").
 */
export async function countClaimableSessionAllocationRecomputes(
  options: SessionAllocationRequestScope & { now?: Date } = {}
): Promise<number> {
  const now = options.now ?? new Date();
  const scopeFilter = requestScopeSql(options);
  const [row] = await withDb((db) =>
    db.$queryRaw<{ claimable: number }[]>(Prisma.sql`
      SELECT count(*)::int AS claimable
      FROM session_allocation_recompute_requests requests
      WHERE ${claimableRequestSql(now)}
        ${scopeFilter}
    `)
  );
  return row?.claimable ?? 0;
}

export const QUEUE_ORGANIZATION_BREAKDOWN_LIMIT = 20;

export type SessionAllocationQueueOrganizationCensus = {
  organizationId: string;

  claimable: number;

  parked: number;
};

export type SessionAllocationQueueCensus = {
  organizations: SessionAllocationQueueOrganizationCensus[];

  claimable: number;
  parked: number;

  parkedOrganizationCount: number;
  claimableOrganizationCount: number;
};

export async function readSessionAllocationQueueCensus(
  options: { now?: Date; limit?: number } = {}
): Promise<SessionAllocationQueueCensus> {
  const now = options.now ?? new Date();
  const claimable = claimableRequestSql(now);
  const limit = Math.max(
    1,
    Math.trunc(options.limit ?? QUEUE_ORGANIZATION_BREAKDOWN_LIMIT)
  );
  const rows = await withDb((db) =>
    db.$queryRaw<
      {
        organizationId: string;
        parked: number;
        claimable: number;
        fleetParked: number;
        fleetClaimable: number;
        parkedOrganizationCount: number;
        claimableOrganizationCount: number;
      }[]
    >(Prisma.sql`
      WITH census AS (
        SELECT requests.organization_id AS organization_id,
               count(*) FILTER (WHERE ${PARKED_REQUEST_SQL})::int AS parked,
               count(*) FILTER (WHERE ${claimable})::int AS claimable
        FROM session_allocation_recompute_requests requests
        GROUP BY requests.organization_id
      ),
      fleet AS (
        SELECT coalesce(sum(parked), 0)::int AS "fleetParked",
               coalesce(sum(claimable), 0)::int AS "fleetClaimable",
               (count(*) FILTER (WHERE parked > 0))::int
                 AS "parkedOrganizationCount",
               (count(*) FILTER (WHERE claimable > 0))::int
                 AS "claimableOrganizationCount"
        FROM census
      ),
      ranked AS (
        (SELECT organization_id, parked, claimable FROM census
         WHERE parked > 0
         ORDER BY parked DESC, organization_id
         LIMIT ${limit})
        UNION
        (SELECT organization_id, parked, claimable FROM census
         WHERE claimable > 0
         ORDER BY claimable DESC, organization_id
         LIMIT ${limit})
      )
      SELECT ranked.organization_id::text AS "organizationId",
             ranked.parked,
             ranked.claimable,
             fleet."fleetParked",
             fleet."fleetClaimable",
             fleet."parkedOrganizationCount",
             fleet."claimableOrganizationCount"
      FROM ranked, fleet
      ORDER BY ranked.organization_id
    `)
  );
  return {
    claimable: rows[0]?.fleetClaimable ?? 0,
    claimableOrganizationCount: rows[0]?.claimableOrganizationCount ?? 0,
    organizations: rows.map((row) => ({
      claimable: row.claimable,
      organizationId: row.organizationId,
      parked: row.parked,
    })),
    parked: rows[0]?.fleetParked ?? 0,
    parkedOrganizationCount: rows[0]?.parkedOrganizationCount ?? 0,
  };
}

/**
 * Every reason a request is parked: no drain claims it until something clears
 * the code. The reasons differ in WHO clears it —
 * {@link releaseParkedSessionAllocationRecomputes} releases a
 * {@link SessionAllocationRecomputeErrorCode.StatementTimeout} park on a
 * bounded cycle; {@link enqueueSessionAllocationRecomputes} releases the
 * {@link ENQUEUE_RELEASED_ERROR_CODES}; an
 * {@link SessionAllocationRecomputeErrorCode.AmbiguousSource} park waits for a
 * human. So a reader of the parked POPULATION uses this list while each
 * release path names the codes it clears; consolidating them is the defect,
 * not the cleanup.
 */
const PARKING_ERROR_CODES = [
  SessionAllocationRecomputeErrorCode.StatementTimeout,
  SessionAllocationRecomputeErrorCode.Abandoned,
  SessionAllocationRecomputeErrorCode.AmbiguousSource,
  SessionAllocationRecomputeErrorCode.NotReconciled,
] as const;

const PARKED_REQUEST_SQL = Prisma.sql`requests.last_error_code IN (${Prisma.join(
  [...PARKING_ERROR_CODES]
)})`;

const UNPARKED_REQUEST_SQL = Prisma.join(
  PARKING_ERROR_CODES.map(
    (code) => Prisma.sql`requests.last_error_code IS DISTINCT FROM ${code}`
  ),
  " AND "
);

function claimableRequestSql(now: Date): Prisma.Sql {
  return Prisma.sql`${UNPARKED_REQUEST_SQL}
        AND requests.claimed_at IS NULL
        AND requests.next_attempt_at <= ${now}`;
}

/**
 * Each named session's request generation, keyed by session; a session with
 * no request is absent from the map. Read before a projection reads its
 * inputs, it is the fence {@link parkTimedOutSessionAllocationRecomputes} and
 * {@link parkAmbiguousSourceSessionAllocationRecomputes} hold the park to.
 */
export type SessionAllocationRecomputeGenerations = ReadonlyMap<string, number>;

export async function readSessionAllocationRecomputeGenerations(
  sessionIds: readonly string[]
): Promise<SessionAllocationRecomputeGenerations> {
  const ids = [...new Set(sessionIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await withDb((db) =>
    db.$queryRaw<{ sessionArtifactId: string; claimGeneration: number }[]>(
      Prisma.sql`
        SELECT session_artifact_id::text AS "sessionArtifactId",
          claim_generation AS "claimGeneration"
        FROM session_allocation_recompute_requests
        WHERE session_artifact_id = ANY(CAST(${ids} AS UUID[]))
      `
    )
  );
  return new Map(
    rows.map((row) => [row.sessionArtifactId, row.claimGeneration])
  );
}

/**
 * The parks a new enqueue releases (operator ruling, Cosimo Corrigan,
 * 2026-12-02: "Restore the enqueue release for abandoned and not_reconciled").
 * Not `ambiguous_source` (2026-12-01: "they will never recover") and not
 * `statement_timeout`, which the retry route releases.
 */
const ENQUEUE_RELEASED_ERROR_CODES = [
  SessionAllocationRecomputeErrorCode.Abandoned,
  SessionAllocationRecomputeErrorCode.NotReconciled,
] as const;

const ENQUEUE_RELEASED_REQUEST_SQL = Prisma.sql`session_allocation_recompute_requests.last_error_code IN (${Prisma.join(
  [...ENQUEUE_RELEASED_ERROR_CODES]
)})`;

export type SessionAllocationRequestScope = {
  organizationId?: string;
  sessionIds?: readonly string[];
};

function requestScopeSql(scope: SessionAllocationRequestScope): Prisma.Sql {
  const clauses: Prisma.Sql[] = [];
  if (scope.organizationId !== undefined) {
    clauses.push(
      Prisma.sql`AND requests.organization_id = CAST(${scope.organizationId} AS UUID)`
    );
  }
  if (scope.sessionIds !== undefined) {
    clauses.push(
      Prisma.sql`AND requests.session_artifact_id = ANY(CAST(${[
        ...scope.sessionIds,
      ]} AS UUID[]))`
    );
  }
  return clauses.length === 0 ? Prisma.empty : Prisma.join(clauses, " ");
}
