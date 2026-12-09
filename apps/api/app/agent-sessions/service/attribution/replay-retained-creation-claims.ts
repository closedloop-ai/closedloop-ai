import {
  AttributionRelationshipKind,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  OPERATION_EVIDENCE_EXTRACTOR_VERSION,
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import { classifyReconciledClaim } from "@repo/lib/attribution/classify-reconciled-claim";
import { claimedReceiptIds } from "@repo/lib/attribution/reconcile-operation-claims";
import type { AgentSessionUpsertTx } from "../records";
import {
  reconcileSessionClaims,
  releaseDisplacedReceipts,
  replaceSessionEvidenceRows,
  toEvidenceRow,
} from "./persist-operation-evidence";
import type { SessionScope } from "./persist-operation-evidence-pages";
import { settleSyncedClaimsWithRivals } from "./receipt-holders";
import { resolveClaimTargets } from "./resolve-claim-targets";

export async function replayRetainedCreationClaims(
  tx: AgentSessionUpsertTx,
  scope: SessionScope,
  retained: readonly OperationClaim[]
): Promise<{ recovered: number; affectedSessionIds: string[] }> {
  const creates = retained.filter(
    (claim) =>
      claim.source === OperationClaimSource.ClosedloopMcp &&
      claim.operationKind === OperationKind.Create
  );
  const prior = await tx.agentSessionOperationEvidence.findMany({
    where: {
      ...scope,
      claimKey: { in: creates.map(({ claimKey }) => claimKey) },
    },
    select: {
      claimKey: true,
      receiptId: true,
      source: true,
      contestedReceiptId: true,
    },
  });
  const protectedKeys = new Set(
    prior
      .filter(
        (row) =>
          row.receiptId ||
          row.contestedReceiptId ||
          row.source !== OperationSource.Mcp
      )
      .map((row) => row.claimKey)
  );
  const claims = creates.filter((claim) => !protectedKeys.has(claim.claimKey));
  if (!claims.length) {
    return { recovered: 0, affectedSessionIds: [] };
  }
  const rewritten = {
    claimKey: { in: claims.map(({ claimKey }) => claimKey) },
  };
  const { principalUserId, reconciled } = await reconcileSessionClaims(
    tx,
    scope,
    claims,
    rewritten
  );
  const targets = await resolveClaimTargets(
    tx,
    scope.organizationId,
    claims.map(withResultTarget)
  );
  const proven = reconciled.filter(
    (entry) =>
      entry.receipt?.createdArtifactId &&
      !entry.claim.ambiguous &&
      claimedReceiptIds(entry.claim).includes(entry.receipt.id) &&
      targets.observed(withResultTarget(entry.claim)).artifactId ===
        entry.receipt.createdArtifactId &&
      classifyReconciledClaim(entry, null).kind ===
        AttributionRelationshipKind.Creation
  );
  if (!proven.length) {
    return { recovered: 0, affectedSessionIds: [] };
  }
  const displaced = await releaseDisplacedReceipts(
    tx,
    scope.organizationId,
    proven
  );
  const { settled, touchedSessionIds } = await settleSyncedClaimsWithRivals(
    tx,
    scope,
    principalUserId,
    proven
  );
  const snapshot = await tx.agentSessionOperationEvidenceSnapshot.findUnique({
    where: scope,
    select: { digest: true },
  });
  const rows = settled.map((entry) =>
    toEvidenceRow(
      { ...entry, claim: withResultTarget(entry.claim) },
      {
        ...scope,
        targets,
        digest: snapshot?.digest ?? null,
        extractorVersion: OPERATION_EVIDENCE_EXTRACTOR_VERSION,
      }
    )
  );
  await replaceSessionEvidenceRows(
    tx,
    scope,
    {
      source: OperationSource.Mcp,
      receiptId: null,
      contestedReceiptId: null,
      claimKey: { in: rows.map((row) => row.claimKey) },
    },
    rows
  );
  await tx.agentSessionOperationEvidenceSnapshot.updateMany({
    where: scope,
    data: { linksSyncedDigest: null },
  });
  const affectedSessionIds = [
    ...new Set([scope.agentSessionId, ...displaced, ...touchedSessionIds]),
  ];
  return {
    recovered: rows.filter(
      (row) => row.relationshipKind === AttributionRelationshipKind.Creation
    ).length,
    affectedSessionIds,
  };
}

function withResultTarget(claim: OperationClaim): OperationClaim {
  const { inputTargets: _parents, ...result } = claim;
  return result;
}
