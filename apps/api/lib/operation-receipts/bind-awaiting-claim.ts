import "server-only";

import {
  OperationEvidenceOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { resolveReceiptClaimants } from "@repo/lib/attribution/receipt-claimants";
import {
  FINGERPRINT_WINDOW_MS,
  storedOperationKind,
} from "@repo/lib/attribution/receipt-outcome";
import { withSessionAllocationInvalidation } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import {
  applyClaimantResolution,
  claimWindowEnd,
  type SettledClaimant,
} from "@/app/agent-sessions/service/attribution/receipt-holders";
import { syncSessionEvidenceLinks } from "@/app/agent-sessions/service/attribution/session-evidence-links";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";

export const FINGERPRINT_CANDIDATE_LIMIT = 50;

const CANDIDATE_SELECT = {
  id: true,
  agentSessionId: true,
  invokedAt: true,
  session: {
    select: {
      harness: true,
      externalSessionId: true,
      computeTargetId: true,
      sessionStartedAt: true,
    },
  },
} as const;

export async function bindAwaitingClaimForReceipt(
  receiptId: string,
  organizationId: string
): Promise<void> {
  if (!(await isAttributionEvidenceEnabledForOrganization(organizationId))) {
    return;
  }
  const touched = await withSessionAllocationInvalidation(() =>
    withDb.tx((tx) => bindInTransaction(tx, receiptId, organizationId))
  );
  await syncSessionEvidenceLinks(organizationId, touched);
}

export async function bindWaitingClaimsOfSessions(
  organizationId: string,
  agentSessionIds: readonly string[]
): Promise<string[]> {
  if (agentSessionIds.length === 0) {
    return [];
  }
  const receiptIds = await withDb((db) =>
    receiptsWaitingClaimsCouldBind(db, organizationId, agentSessionIds)
  );
  const touched = new Set<string>();
  for (const receiptId of receiptIds) {
    for (const sessionId of await withDb.tx((tx) =>
      bindInTransaction(tx, receiptId, organizationId)
    )) {
      touched.add(sessionId);
    }
  }
  return [...touched];
}

async function bindInTransaction(
  tx: TransactionClient,
  receiptId: string,
  organizationId: string
): Promise<string[]> {
  const receipt = await tx.artifactOperationReceipt.findFirst({
    where: { id: receiptId, organizationId },
  });
  if (!(receipt && (receipt.clientCallId || receipt.requestFingerprint))) {
    return [];
  }
  const alreadyBound = await tx.agentSessionOperationEvidence.findFirst({
    where: { organizationId, receiptId },
    select: { id: true },
  });
  if (alreadyBound) {
    return [];
  }
  const waiting = {
    organizationId: receipt.organizationId,
    source: OperationSource.Mcp,
    outcome: OperationEvidenceOutcome.AwaitingReceipt,
    operationKind: storedOperationKind(receipt.operationKind),
    receiptId: null,
    session: { artifact: { createdById: receipt.principalUserId } },
  };
  const byCallId = receipt.clientCallId
    ? await tx.agentSessionOperationEvidence.findMany({
        where: { ...waiting, providerCallId: receipt.clientCallId },
        select: CANDIDATE_SELECT,
        take: FINGERPRINT_CANDIDATE_LIMIT + 1,
      })
    : [];
  const candidates =
    byCallId.length > 0 ? byCallId : await fingerprintCandidates(tx, receipt);
  if (candidates.length > FINGERPRINT_CANDIDATE_LIMIT) {
    return [];
  }
  const resolution = resolveReceiptClaimants(
    candidates.map(
      (row): SettledClaimant => ({
        evidenceId: row.id,
        agentSessionId: row.agentSessionId,
        session: row.session,
        invokedAt: row.invokedAt,
        sessionStartedAt: row.session.sessionStartedAt,
        byIdentity: byCallId.length > 0,
        heldReceipt: false,
      })
    )
  );
  if (!resolution) {
    return [];
  }
  return await applyClaimantResolution(tx, organizationId, receipt, resolution);
}

async function fingerprintCandidates(
  tx: TransactionClient,
  receipt: {
    organizationId: string;
    principalUserId: string;
    operationKind: string;
    requestFingerprint: string | null;
    requestedAt: Date;
  }
): Promise<FingerprintCandidate[]> {
  if (!receipt.requestFingerprint) {
    return [];
  }
  const windowEnd = Prisma.sql`CASE
      WHEN jsonb_typeof(e.anchors -> 'resultAt') = 'string' THEN
        CASE WHEN pg_input_is_valid(e.anchors ->> 'resultAt', 'timestamptz')
          THEN (e.anchors ->> 'resultAt')::timestamptz AT TIME ZONE 'UTC'
        END
      ELSE e.invoked_at
    END`;
  const rows = await tx.$queryRaw<FingerprintCandidateRow[]>(Prisma.sql`
    SELECT e.id,
           e.agent_session_id AS "agentSessionId",
           e.invoked_at AS "invokedAt",
           d.harness,
           d.external_session_id AS "externalSessionId",
           d.compute_target_id AS "computeTargetId",
           d.session_started_at AS "sessionStartedAt"
    FROM agent_session_operation_evidence e
    JOIN session_detail d ON d.artifact_id = e.agent_session_id
    JOIN artifacts a ON a.id = e.agent_session_id
    WHERE e.organization_id = ${receipt.organizationId}::uuid
      AND e.source = ${OperationSource.Mcp}
      AND e.outcome = ${OperationEvidenceOutcome.AwaitingReceipt}
      AND e.operation_kind = ${storedOperationKind(receipt.operationKind)}
      AND e.receipt_id IS NULL
      AND a.created_by_id = ${receipt.principalUserId}::uuid
      AND e.request_fingerprint = ${receipt.requestFingerprint}
      AND e.invoked_at <= ${receipt.requestedAt}::timestamp
      AND ${windowEnd} + ${FINGERPRINT_WINDOW_MS}::int * interval '1 millisecond'
        >= ${receipt.requestedAt}::timestamp
    ORDER BY e.invoked_at DESC, e.id DESC
    LIMIT ${FINGERPRINT_CANDIDATE_LIMIT + 1}::int
  `);
  return rows.map(
    ({
      harness,
      externalSessionId,
      computeTargetId,
      sessionStartedAt,
      ...row
    }) => ({
      ...row,
      session: {
        harness,
        externalSessionId,
        computeTargetId,
        sessionStartedAt,
      },
    })
  );
}

type FingerprintCandidateRow = {
  id: string;
  agentSessionId: string;
  invokedAt: Date | null;
  harness: string;
  externalSessionId: string;
  computeTargetId: string;
  sessionStartedAt: Date;
};

type FingerprintCandidate = {
  id: string;
  agentSessionId: string;
  invokedAt: Date | null;
  session: {
    harness: string;
    externalSessionId: string;
    computeTargetId: string;
    sessionStartedAt: Date;
  };
};

async function receiptsWaitingClaimsCouldBind(
  db: Pick<
    TransactionClient,
    "agentSessionOperationEvidence" | "artifactOperationReceipt"
  >,
  organizationId: string,
  agentSessionIds: readonly string[]
): Promise<string[]> {
  const waiting = await db.agentSessionOperationEvidence.findMany({
    where: {
      organizationId,
      agentSessionId: { in: [...agentSessionIds] },
      source: OperationSource.Mcp,
      outcome: OperationEvidenceOutcome.AwaitingReceipt,
      receiptId: null,
    },
    select: {
      providerCallId: true,
      requestFingerprint: true,
      invokedAt: true,
      anchors: true,
      session: { select: { artifact: { select: { createdById: true } } } },
    },
  });
  const arms = waiting.flatMap((claim) => {
    const owner = claim.session.artifact.createdById;
    if (!owner) {
      return [];
    }
    const byCallId = claim.providerCallId
      ? [{ principalUserId: owner, clientCallId: claim.providerCallId }]
      : [];
    const end = claimWindowEnd(claim);
    const byFingerprint =
      claim.requestFingerprint && claim.invokedAt && !Number.isNaN(end)
        ? [
            {
              principalUserId: owner,
              requestFingerprint: claim.requestFingerprint,
              requestedAt: {
                gte: claim.invokedAt,
                lte: new Date(end + FINGERPRINT_WINDOW_MS),
              },
            },
          ]
        : [];
    return [...byCallId, ...byFingerprint];
  });
  if (arms.length === 0) {
    return [];
  }
  const receipts = await db.artifactOperationReceipt.findMany({
    where: { organizationId, OR: arms },
    orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return receipts.map((receipt) => receipt.id);
}
