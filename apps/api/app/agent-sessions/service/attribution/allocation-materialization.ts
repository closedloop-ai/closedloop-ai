/**
 * ISS-13132 (PRD-802): which sessions hold no stored allocation, and which hold
 * one that a recomputation would change.
 *
 * The predicate reads stored columns only, so deciding that a session needs a
 * recomputation costs no kernel run — which is what lets one bounded runner
 * serve both the one-time history and the repair of a post-commit write that
 * failed or died (ISS-13130 AC-2 left that window open). Hooking the writers
 * that change the inputs is ISS-13131's; nothing recomputes in order to find a
 * disagreement since ISS-14550 retired ISS-13133's sweep.
 *
 * The stale population is selected for the WHOLE FLEET in one statement
 * (ISS-14393 AC-1), bounded by the caller's enqueue budget and carrying no
 * `ORDER BY`, because the id-ordered walk is what the production readings on
 * ISS-14393 found expensive. Those readings are of the earlier, unlimited
 * statement; the operator waived AC-3's low-fraction reading on them (Cosimo
 * Corrigan, 2026-11-30).
 *
 * Arbitrary row order is safe BECAUSE of the queued-or-parked exclusion: a
 * selected session holds a request until the drain settles it, so it is not
 * selected again and a truncated run cannot re-take the same rows forever.
 * Without that exclusion this would need an order to converge.
 */
import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { Prisma, withDb } from "@repo/database";
import { SESSION_ALLOCATION_POLICY_VERSION } from "./session-allocation-inputs";

export const AllocationMaterializationReason = {
  Absent: "absent",
  StaleContractVersion: "stale_contract_version",
  StalePolicyVersion: "stale_policy_version",

  StaleSessionWrite: "stale_session_write",
} as const;
export type AllocationMaterializationReason =
  (typeof AllocationMaterializationReason)[keyof typeof AllocationMaterializationReason];

export type SessionNeedingAllocation = {
  sessionArtifactId: string;
  /**
   * Read back rather than passed in: one fleet-wide statement serves every
   * admitted organization, and the enqueue is per organization.
   */
  organizationId: string;
  reason: AllocationMaterializationReason;
};

export type AllocationMaterializationCoverage = {
  sessions: number;

  materialized: number;
};

/**
 * Every session needing an allocation across the admitted organizations, in
 * one statement and in no particular order.
 *
 * `organizationIds` is a set-membership test, not a scope the caller iterates:
 * `attribution-evidence-policy` gates which organizations this lane may touch
 * at all (PRD-800), and a fleet-wide selection that ignored it would enqueue
 * sessions the drain then refuses per organization — queue churn for work that
 * cannot proceed. Keeping it inside the statement is also what holds AC-6:
 * were it applied to the rows afterwards, a bounded run could spend its budget
 * on organizations the flag excludes and reach FEWER sessions than the walk it
 * replaces.
 */
export async function readSessionsNeedingAllocation(input: {
  organizationIds: readonly string[];
  /**
   * Rows to read at most. The caller passes its enqueue budget plus one, so the
   * extra row is how it learns work was left behind without a second read.
   *
   * A bare `LIMIT` and NOT an `ORDER BY`, for the reason above. The limit
   * bounds what a version bump can return, which is the one event that makes
   * every session in the fleet stale at once.
   */
  limit: number;
}): Promise<SessionNeedingAllocation[]> {
  const organizationIds = [...new Set(input.organizationIds)];
  if (organizationIds.length === 0) {
    return [];
  }
  if (!Number.isFinite(input.limit)) {
    // No ceiling is invented here: every caller holds an enqueue budget, so a
    // non-finite limit is the caller being wrong, not a population to cap.
    throw new Error(
      `readSessionsNeedingAllocation needs a finite limit, got ${input.limit}`
    );
  }
  const limit = Math.max(1, Math.trunc(input.limit));
  const rows = await withDb(
    (db) => db.$queryRaw<
      { sessionArtifactId: string; organizationId: string; reason: string }[]
    >`
      SELECT detail.artifact_id AS "sessionArtifactId",
        detail.organization_id AS "organizationId",
        ${REASON_EXPRESSION} AS reason
      FROM ${SESSION_MATERIALIZATION_SOURCE}
      WHERE detail.organization_id = ANY(${organizationIds}::uuid[])
        AND (${NEEDS_ALLOCATION_PREDICATE})
        AND ${NOT_ALREADY_ENQUEUED}
      LIMIT ${limit}
    `
  );
  return rows.map((row) => ({
    organizationId: row.organizationId,
    reason: materializationReason(row.reason),
    sessionArtifactId: row.sessionArtifactId,
  }));
}

/**
 * How many of the named organizations still hold sessions this lane has
 * neither allocated nor queued.
 *
 * Asks "is the fill still holding work it has not enqueued yet". This was
 * ISS-14326 AC-8's guard, keeping the retry route's expensive sessions from
 * starting beside a backlog mid-fill, until ISS-14864 found the guard shut in
 * the steady state and dropped it: the retry route now REPORTS this and never
 * gates on it, so the one caller reads it to explain a run, not to skip one.
 *
 * It read the per-organization cursor until ISS-14393 AC-2 deleted that read;
 * ISS-14880 drops the table itself. The question was never about cursors, so
 * it is answered from the predicate that defines the work instead — the same
 * one the selection uses, including the queued-or-parked exclusion, so
 * "outstanding" here means exactly what the next fill would pick up.
 *
 * Counted in ORGANIZATIONS, not sessions, because that is what the summary
 * field it feeds has always reported.
 */
export async function countOrganizationsNeedingAllocation(
  organizationIds: readonly string[]
): Promise<number> {
  const ids = [...new Set(organizationIds)];
  if (ids.length === 0) {
    return 0;
  }
  const [row] = await withDb(
    (db) => db.$queryRaw<{ organizations: number }[]>`
      SELECT count(DISTINCT detail.organization_id)::int AS organizations
      FROM ${SESSION_MATERIALIZATION_SOURCE}
      WHERE detail.organization_id = ANY(${ids}::uuid[])
        AND (${NEEDS_ALLOCATION_PREDICATE})
        AND ${NOT_ALREADY_ENQUEUED}
    `
  );
  return row?.organizations ?? 0;
}

export async function readAllocationMaterializationCoverage(
  organizationId: string
): Promise<AllocationMaterializationCoverage> {
  const [row] = await withDb(
    (db) => db.$queryRaw<{ sessions: number; materialized: number }[]>`
      SELECT
        count(*)::int AS sessions,
        count(*) FILTER (
          WHERE NOT (${NEEDS_ALLOCATION_PREDICATE})
        )::int AS materialized
      FROM ${SESSION_MATERIALIZATION_SOURCE}
      WHERE detail.organization_id = ${organizationId}::uuid
    `
  );
  return {
    sessions: row?.sessions ?? 0,
    materialized: row?.materialized ?? 0,
  };
}

/**
 * The allocation row joins on BOTH columns of its composite key, so a row filed
 * under another organization's id can never answer for this one's session.
 *
 * `artifacts` is NOT joined. It contributed three things — the organization
 * filter, `type = 'SESSION'`, and the id — and `session_detail` carries all
 * three: `organization_id` denormalized by ISS-13034, `artifact_id` as its own
 * primary key, and the type implicitly, every row of it being a session. The
 * population is identical rather than merely similar: the join was already
 * inner, so a SESSION artifact without a detail row was excluded before, and
 * the detail→artifact FK cascades, so a detail row without an artifact cannot
 * exist. Migration 20261030130100 enforces the organization column on INSERT
 * and on UPDATE and moves it with its artifact, so this cannot silently scope
 * to the wrong organization.
 *
 * This is the defect ISS-13034 fixed next door — the Sessions list reached its
 * org through `artifacts` and read every session across all orgs — which the
 * allocation predicate never had applied to it.
 */
const SESSION_MATERIALIZATION_SOURCE = Prisma.sql`
  session_detail AS detail
  LEFT JOIN agent_session_allocations AS allocation
    ON allocation.session_artifact_id = detail.artifact_id
    AND allocation.organization_id = detail.organization_id
`;

/**
 * A session already holding a request is already on the work list, so
 * selecting it again spends the run's session budget on an upsert that changes
 * nothing. Measured 2026-11-30: the walk re-enqueued the same 36 parked
 * requests on every pass, because a park leaves the row in place and the
 * predicate keeps matching the session behind it (ISS-14864).
 *
 * It is the queued-or-parked exclusion ISS-14393 AC-4 required before the
 * per-organization cursor came out: with no cursor to advance past them,
 * sessions that cannot be allocated would otherwise be the whole of what a run
 * selects. It is also what makes the unordered selection converge, since a
 * selected session stops matching until the drain settles it.
 *
 * Keyed on `session_artifact_id` alone because that is the queue's unique, so
 * one session has at most one request and no organization term can narrow it.
 *
 * Deliberately NOT in {@link readAllocationMaterializationCoverage}: a queued
 * session is still unmaterialized, and hiding it there would publish a
 * denominator that counts work in flight as work done.
 */
const NOT_ALREADY_ENQUEUED = Prisma.sql`
  NOT EXISTS (
    SELECT 1
    FROM session_allocation_recompute_requests AS requests
    WHERE requests.session_artifact_id = detail.artifact_id
  )
`;

const NEEDS_ALLOCATION_PREDICATE = Prisma.sql`
  allocation.session_artifact_id IS NULL
  OR allocation.contract_version <> ${ATTRIBUTION_CONTRACT_VERSION}
  OR allocation.policy_version <> ${SESSION_ALLOCATION_POLICY_VERSION}
  OR detail.updated_at > allocation.as_of
`;

const REASON_EXPRESSION = Prisma.sql`
  CASE
    WHEN allocation.session_artifact_id IS NULL
      THEN ${AllocationMaterializationReason.Absent}
    WHEN allocation.contract_version <> ${ATTRIBUTION_CONTRACT_VERSION}
      THEN ${AllocationMaterializationReason.StaleContractVersion}
    WHEN allocation.policy_version <> ${SESSION_ALLOCATION_POLICY_VERSION}
      THEN ${AllocationMaterializationReason.StalePolicyVersion}
    ELSE ${AllocationMaterializationReason.StaleSessionWrite}
  END
`;

const MATERIALIZATION_REASONS_BY_VALUE = Object.values(
  AllocationMaterializationReason
).reduce<Record<string, AllocationMaterializationReason>>((table, reason) => {
  table[reason] = reason;
  return table;
}, Object.create(null));

function materializationReason(value: string): AllocationMaterializationReason {
  const reason = MATERIALIZATION_REASONS_BY_VALUE[value];
  if (reason === undefined) {
    throw new Error(`unknown allocation materialization reason: ${value}`);
  }
  return reason;
}
