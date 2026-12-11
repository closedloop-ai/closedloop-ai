import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { Result } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import type {
  AssociationSegment,
  PricedAllocation,
} from "@repo/lib/allocation/allocation-contract";
import {
  type Allocation,
  type ReconciliationFailure,
  ReconciliationFailureKind,
} from "@repo/lib/allocation/allocation-contract";
import {
  type AllocationEvidence,
  branchRecipientsByName,
  recipientsAndOperations,
} from "@repo/lib/attribution/allocation-inputs";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { getPrismaRawQuerySqlState } from "@/lib/db-utils";
import { receiptBoundEvidenceSql } from "../evidence-provenance";
import type { AllocationDayShare } from "./session-allocation-buckets";
import { logicalSessionCopies } from "./session-allocation-copies";
import { MICROS_PER_USD } from "./session-allocation-inputs";
import {
  canonicalPullRequestRefs,
  pullRequestRefKey,
} from "./session-allocation-pull-requests";
import {
  runSessionAllocationSql,
  SessionAllocationBudgetExhaustedError,
  type SessionAllocationSqlOutput,
  SessionAllocationStatementTimeoutError,
} from "./session-allocation-sql";
import type { SessionAllocationInputs } from "./session-allocation-statement";

export const ALLOCATION_RECONCILIATION_FAILED_METRIC =
  "agent_sessions.attribution.allocation_reconciliation_failed";

const PULL_REQUEST_REF_RE = /^(.+)#(\d+)$/;
const SLUG_REF_RE = /^[A-Z]+-\d+$/;

export type SessionUsageAllocation = {
  allocation: Allocation;
  priced: PricedAllocation | null;
  coverage: SessionAllocationCoverage;
  unitCount: number;
  sourceEventWindow: { earliest: Date | null; latest: Date | null };
  dayShares: AllocationDayShare[];
  evidenceVersion: number | null;
};

export type SessionAllocationCoverage = {
  unpricedTokens: number;
  allocatedCostMicros: number | null;
  sessionCostGapMicros: number | null;
};

export type AllocationWindow = { start?: Date; end?: Date };

export type WindowAllocation = Result<
  SessionUsageAllocation,
  ReconciliationFailure
>;

export async function allocateSessionUsage(
  input: {
    organizationId: string;
    agentSessionId: string;
  },
  statementDeadline?: number
): Promise<Result<SessionUsageAllocation, ReconciliationFailure>> {
  const allocated = await allocateSessionUsageWindows(
    input,
    [{}],
    statementDeadline
  );
  return allocated.ok ? allocated.value[0] : allocated;
}

export async function allocateSessionUsageWindows(
  input: { organizationId: string; agentSessionId: string },
  windows: readonly AllocationWindow[],
  statementDeadline?: number
): Promise<Result<WindowAllocation[], ReconciliationFailure>> {
  const { inputs, storedMicros, evidenceVersion } =
    await readSessionAllocationInputs(input, earliestStart(windows));
  const allocated = await mapWithDbConcurrency(windows, (window) =>
    runSessionAllocationSql(input, { ...inputs, window }, statementDeadline)
  );
  const ambiguous = allocated.find(
    (result) =>
      !result.ok &&
      result.error.kind === ReconciliationFailureKind.AmbiguousSource
  );
  if (ambiguous && !ambiguous.ok) {
    return reportFailure(input, ambiguous.error);
  }
  return Result.ok(
    allocated.map((result, index): WindowAllocation => {
      if (!result.ok) {
        return reportFailure(input, result.error);
      }
      return Result.ok(
        windowAllocation(result.value, {
          storedMicros,
          evidenceVersion,
          bounded: isBounded(windows[index] ?? {}),
        })
      );
    })
  );
}

function isBounded(window: AllocationWindow): boolean {
  return window.start !== undefined || window.end !== undefined;
}

function earliestStart(windows: readonly AllocationWindow[]): Date | undefined {
  let earliest: Date | undefined;
  for (const { start } of windows) {
    if (!start) {
      return;
    }
    earliest = earliest && earliest < start ? earliest : start;
  }
  return earliest;
}

function reportFailure(
  session: { organizationId: string; agentSessionId: string },
  failure: ReconciliationFailure
): Result<never, ReconciliationFailure> {
  if (recentlyEmitted(session, failure.kind)) {
    return Result.err(failure);
  }
  emitTelemetryMetric({
    metric: ALLOCATION_RECONCILIATION_FAILED_METRIC,
    level: "warn",
    status: "warn",
    organizationId: session.organizationId,
    agentSessionId: session.agentSessionId,
    failureKind: failure.kind,
    ...(failure.sourceKey ? { sourceKey: failure.sourceKey } : {}),
    ...(failure.recipientKey ? { recipientKey: failure.recipientKey } : {}),
    ...(failure.priceKey ? { priceKey: failure.priceKey } : {}),
    ...(failure.category ? { category: failure.category } : {}),
    count: 1,
  });
  return Result.err(failure);
}

function recentlyEmitted(
  session: { organizationId: string; agentSessionId: string },
  kind: ReconciliationFailureKind
): boolean {
  const now = Date.now();
  const key = `${session.organizationId}|${session.agentSessionId}|${kind}`;
  const emittedAt = emittedFailures.get(key);
  if (emittedAt !== undefined && now - emittedAt < FAILURE_EMISSION_TTL_MS) {
    return true;
  }
  if (emittedFailures.size >= FAILURE_EMISSION_MAX_KEYS) {
    for (const [stale, at] of emittedFailures) {
      if (now - at >= FAILURE_EMISSION_TTL_MS) {
        emittedFailures.delete(stale);
      }
    }
    if (emittedFailures.size >= FAILURE_EMISSION_MAX_KEYS) {
      emittedFailures.clear();
    }
  }
  emittedFailures.set(key, now);
  return false;
}

async function readSessionCostMicros(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<number | null> {
  const detail = await withDb((db) =>
    db.sessionDetail.findFirst({
      where: {
        artifactId: session.agentSessionId,
        artifact: { organizationId: session.organizationId },
      },
      select: { estimatedCost: true },
    })
  );
  return detail?.estimatedCost
    ? Number(detail.estimatedCost.mul(MICROS_PER_USD).toFixed(0))
    : null;
}

async function readEvidence(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<VersionedAllocationEvidence[]> {
  const copies = await logicalSessionCopies(session.organizationId, [
    session.agentSessionId,
  ]);
  const sessionIds = copies.get(session.agentSessionId) ?? [
    session.agentSessionId,
  ];
  return await withDb(
    (db) => db.$queryRaw<VersionedAllocationEvidence[]>`
      SELECT target_artifact_id AS "targetArtifactId",
        relationship_kind AS "relationshipKind",
        agent_id AS "agentId",
        invoked_at AS "invokedAt",
        effective_at AS "effectiveAt",
        receipt_id AS "receiptId",
        anchors,
        extractor_version AS "extractorVersion"
      FROM agent_session_operation_evidence
      WHERE organization_id = ${session.organizationId}::uuid
        AND agent_session_id = ANY(${sessionIds}::uuid[])
        AND target_artifact_id IS NOT NULL
        AND relationship_kind = ANY(${ALLOCATION_EVIDENCE_KINDS}::text[])
        AND ${receiptBoundEvidenceSql()}
    `
  );
}

function lowestExtractorVersion(
  evidence: readonly VersionedAllocationEvidence[]
): number | null {
  let lowest: number | null = null;
  for (const row of evidence) {
    if (row.extractorVersion < EARLIEST_REAL_EXTRACTOR_VERSION) {
      continue;
    }
    if (lowest === null || row.extractorVersion < lowest) {
      lowest = row.extractorVersion;
    }
  }
  return lowest;
}

const EARLIEST_REAL_EXTRACTOR_VERSION = 1;

async function readSegments(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<AssociationSegment[]> {
  const rows = await withDb((db) =>
    db.agentSessionActivitySegment.findMany({
      where: {
        agentSessionId: session.agentSessionId,
        session: { artifact: { organizationId: session.organizationId } },
      },
      select: {
        phase: true,
        startMs: true,
        endMs: true,
        workItemRef: true,
        subagentId: true,
      },
    })
  );
  return rows.map((row) => ({
    agentId: row.subagentId,
    phase: row.phase,
    startMs: Number(row.startMs),
    endMs: Number(row.endMs),
    workItemRef: row.workItemRef,
  }));
}

async function resolveWorkItemRefs(
  organizationId: string,
  segments: readonly AssociationSegment[],
  evidence: readonly AllocationEvidence[],
  recipients: ReadonlySet<string>,
  requestedRefs: readonly string[] = []
): Promise<Map<string, string>> {
  const refs = [
    ...new Set([
      ...segments.flatMap((segment) => segment.workItemRef ?? []),
      ...requestedRefs,
    ]),
  ];
  const slugs = refs.filter((ref) => SLUG_REF_RE.test(ref));
  const [artifacts, pullRequestRefs] = await Promise.all([
    slugs.length === 0
      ? []
      : withDb((db) =>
          db.artifact.findMany({
            where: { organizationId, slug: { in: slugs } },
            select: { id: true, slug: true },
          })
        ),
    refs.some((ref) => PULL_REQUEST_REF_RE.test(ref))
      ? canonicalPullRequestRefs(organizationId, [...recipients])
      : new Map<string, string>(),
  ]);
  const resolved = new Map<string, string>();
  for (const [name, branchId] of branchRecipientsByName(evidence)) {
    resolved.set(name, branchId);
  }
  for (const artifact of artifacts) {
    if (artifact.slug && recipients.has(artifact.id)) {
      resolved.set(artifact.slug, artifact.id);
    }
  }
  for (const ref of refs) {
    const match = PULL_REQUEST_REF_RE.exec(ref);
    const branchId =
      match?.[1] && match[2]
        ? pullRequestRefs.get(pullRequestRefKey(match[1], Number(match[2])))
        : undefined;
    if (branchId && recipients.has(branchId)) {
      resolved.set(ref, branchId);
    }
  }
  return resolved;
}

const FAILURE_EMISSION_TTL_MS = 15 * 60 * 1000;
const FAILURE_EMISSION_MAX_KEYS = 10_000;
const emittedFailures = new Map<string, number>();

type VersionedAllocationEvidence = AllocationEvidence & {
  extractorVersion: number;
};

export async function readSessionAllocationInputs(
  input: { organizationId: string; agentSessionId: string },
  readFrom: Date | undefined,
  requestedRefs: readonly string[] = []
): Promise<{
  inputs: Omit<SessionAllocationInputs, "window">;
  storedMicros: number | null;
  evidenceVersion: number | null;
}> {
  const [evidence, segments] = await Promise.all([
    readEvidence(input),
    readSegments(input),
  ]);
  const { recipients, operations } = recipientsAndOperations(evidence);
  const workItemRecipients = await resolveWorkItemRefs(
    input.organizationId,
    segments,
    evidence,
    new Set(recipients),
    requestedRefs
  );
  return {
    inputs: {
      segments,
      operations,
      workItemRecipients,
      recipients,
      readFrom,
    },
    storedMicros: await readSessionCostMicros(input),
    evidenceVersion: lowestExtractorVersion(evidence),
  };
}

function windowAllocation(
  value: SessionAllocationSqlOutput,
  session: {
    storedMicros: number | null;
    evidenceVersion: number | null;
    bounded: boolean;
  }
): SessionUsageAllocation {
  const { totalMicros, minAtMs, maxAtMs } = value;
  return {
    allocation: value.allocation,
    priced: value.priced,
    evidenceVersion: session.evidenceVersion,
    unitCount: value.unitCount,
    sourceEventWindow: {
      earliest: minAtMs === null ? null : new Date(minAtMs),
      latest: maxAtMs === null ? null : new Date(maxAtMs),
    },
    dayShares: value.dayShares,
    coverage: {
      unpricedTokens: value.unpricedTokens,
      allocatedCostMicros: totalMicros,
      sessionCostGapMicros:
        session.storedMicros === null || totalMicros === null || session.bounded
          ? null
          : session.storedMicros - totalMicros,
    },
  };
}

const ALLOCATION_EVIDENCE_KINDS: readonly AttributionRelationshipKind[] = [
  AttributionRelationshipKind.Creation,
  AttributionRelationshipKind.Revision,
  AttributionRelationshipKind.Implementation,
];

export async function allocateSessionUsageForWorkItem(
  input: { organizationId: string; agentSessionId: string },
  workItemRef: string,
  window: Required<AllocationWindow>,
  statementDeadline: number
): Promise<
  Result<
    {
      recipientArtifactId: string | null;
      usage: SessionUsageAllocation | null;
    },
    ReconciliationFailure
  >
> {
  const { inputs, storedMicros, evidenceVersion } =
    await readBudgetedWorkItemInputs(
      input,
      window.start,
      workItemRef,
      statementDeadline
    );
  const recipientArtifactId = inputs.workItemRecipients.get(workItemRef);
  if (!recipientArtifactId) {
    return Result.ok({ recipientArtifactId: null, usage: null });
  }
  const result = await runSessionAllocationSql(
    input,
    { ...inputs, window, includeRecipientPricingCoverage: true },
    statementDeadline
  );
  if (!result.ok) {
    return reportFailure(input, result.error);
  }
  return Result.ok({
    recipientArtifactId,
    usage: windowAllocation(result.value, {
      storedMicros,
      evidenceVersion,
      bounded: true,
    }),
  });
}

async function readBudgetedWorkItemInputs(
  input: { organizationId: string; agentSessionId: string },
  start: Date,
  workItemRef: string,
  deadline: number
) {
  const remaining = Math.floor(deadline - Date.now());
  if (remaining < 1) {
    throw new SessionAllocationBudgetExhaustedError(
      "Mesh allocation input deadline passed"
    );
  }
  try {
    return await withDb.tx(
      async (db) => {
        await db.$executeRaw`SET LOCAL statement_timeout = ${Prisma.raw(String(remaining))}`;
        return readSessionAllocationInputs(input, start, [workItemRef]);
      },
      { timeout: remaining, maxWait: Math.min(remaining, 5000) }
    );
  } catch (error) {
    if (getPrismaRawQuerySqlState(error) === "57014") {
      throw new SessionAllocationStatementTimeoutError(
        "Mesh allocation inputs reached the deadline",
        { cause: error }
      );
    }
    throw error;
  }
}
