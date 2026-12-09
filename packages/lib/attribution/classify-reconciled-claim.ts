import {
  AttributionRelationshipKind,
  type OperationEvidenceOutcome,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";
import { OperationClaimSource } from "@repo/api/src/types/operation-claims";
import {
  classifyOperation,
  type OperationClassification,
} from "./classify-operation";
import { receiptContentChanged, storedOperationKind } from "./receipt-outcome";
import type {
  ReceiptCandidate,
  ReconciledClaim,
} from "./reconcile-operation-claims";

export type ReconciledClaimClassification = OperationClassification & {
  operationKind: OperationKind;
  targetArtifactId: string | null;
};

export function classifyReconciledClaim(
  entry: ReconciledClaim,
  observedArtifactId: string | null
): ReconciledClaimClassification {
  const { claim, receipt } = entry;
  if (receipt) {
    return classifyBoundReceipt(receipt, entry.outcome);
  }
  const operationKind = claim.operationKind ?? OperationKind.Unsupported;
  if (claim.source === OperationClaimSource.Reference) {
    return {
      operationKind,
      targetArtifactId: observedArtifactId,
      kind: AttributionRelationshipKind.Reference,
    };
  }
  return {
    operationKind,
    targetArtifactId: observedArtifactId,
    ...classifyOperation({
      operationKind,
      outcome: entry.outcome,
      targetMatched: true,
    }),
  };
}

export type BoundReceipt = Pick<
  ReceiptCandidate,
  | "operationKind"
  | "targetArtifactId"
  | "createdArtifactId"
  | "changedFields"
  | "contentDigestBefore"
  | "contentDigestAfter"
>;

export function classifyBoundReceipt(
  receipt: BoundReceipt,
  outcome: OperationEvidenceOutcome
): ReconciledClaimClassification {
  const operationKind = storedOperationKind(receipt.operationKind);
  return {
    operationKind,
    targetArtifactId:
      operationKind === OperationKind.Create
        ? receipt.createdArtifactId
        : receipt.targetArtifactId,
    ...classifyOperation({
      operationKind,
      outcome,
      targetMatched: true,
      contentChanged: receiptContentChanged(receipt),
      changedFields: receipt.changedFields,
    }),
  };
}
