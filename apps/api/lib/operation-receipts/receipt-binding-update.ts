import {
  OperationEvidenceOutcome,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";
import {
  ATTRIBUTION_POLICY_VERSION,
  classifyOperation,
} from "@repo/lib/attribution/classify-operation";
import { classifyBoundReceipt } from "@repo/lib/attribution/classify-reconciled-claim";
import { receiptOutcome } from "@repo/lib/attribution/receipt-outcome";

export type BindableReceipt = {
  id: string;
  operationKind: string;
  outcome: string;
  targetArtifactId: string | null;
  createdArtifactId: string | null;
  committedAt: Date | null;
  changedFields: string[];
  versionNumber: number | null;
  contentDigestBefore: string | null;
  contentDigestAfter: string | null;
};

export function receiptBindingUpdate(receipt: BindableReceipt) {
  const outcome = receiptOutcome(receipt.outcome);
  const classification = classifyBoundReceipt(receipt, outcome);
  return {
    receiptId: receipt.id,
    contestedReceiptId: null,
    outcome,
    targetArtifactId: classification.targetArtifactId,
    relationshipKind: classification.kind,
    unresolvedReason: classification.unresolvedReason ?? null,
    effectiveAt: receipt.committedAt,
    changedFields: receipt.changedFields,
    versionNumber: receipt.versionNumber,
    policyVersion: ATTRIBUTION_POLICY_VERSION,
  };
}

export function releasedReceiptUpdate(
  outcome: OperationEvidenceOutcome,
  receiptId: string,
  release: { heldReceipt: boolean } = { heldReceipt: false }
) {
  const released = classifyOperation({
    operationKind: OperationKind.Unsupported,
    outcome,
    targetMatched: true,
  });
  return {
    receiptId: null,
    contestedReceiptId:
      outcome === OperationEvidenceOutcome.Ambiguous ? receiptId : null,
    outcome,
    relationshipKind: released.kind,
    unresolvedReason: released.unresolvedReason ?? null,
    effectiveAt: null,
    changedFields: [],
    versionNumber: null,
    ...(release.heldReceipt ? { targetArtifactId: null } : {}),
  };
}
