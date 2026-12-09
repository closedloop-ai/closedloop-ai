import {
  OperationEvidenceOutcome,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";

export const FINGERPRINT_WINDOW_MS = 120_000;

export function receiptOutcome(outcome: string): OperationEvidenceOutcome {
  switch (outcome) {
    case OperationEvidenceOutcome.Committed:
      return OperationEvidenceOutcome.Committed;
    case OperationEvidenceOutcome.NoOp:
      return OperationEvidenceOutcome.NoOp;
    case OperationEvidenceOutcome.Rejected:
      return OperationEvidenceOutcome.Rejected;
    default:
      return OperationEvidenceOutcome.Ambiguous;
  }
}

const KNOWN_OPERATION_KINDS: readonly string[] = Object.values(OperationKind);

function isOperationKind(value: string): value is OperationKind {
  return KNOWN_OPERATION_KINDS.includes(value);
}

export function storedOperationKind(value: string): OperationKind {
  return isOperationKind(value) ? value : OperationKind.Unsupported;
}

export function receiptContentChanged(receipt: {
  contentDigestBefore: string | null;
  contentDigestAfter: string | null;
}): boolean {
  return (
    receipt.contentDigestAfter !== null &&
    receipt.contentDigestBefore !== receipt.contentDigestAfter
  );
}

const KNOWN_EVIDENCE_OUTCOMES: readonly string[] = Object.values(
  OperationEvidenceOutcome
);

function isEvidenceOutcome(value: string): value is OperationEvidenceOutcome {
  return KNOWN_EVIDENCE_OUTCOMES.includes(value);
}

export function storedEvidenceOutcome(value: string): OperationEvidenceOutcome {
  return isEvidenceOutcome(value) ? value : OperationEvidenceOutcome.Ambiguous;
}

export function receiptKindMatchesClaim(
  receiptOperationKind: string,
  claimOperationKind: string | null | undefined
): boolean {
  return (
    claimOperationKind === null ||
    claimOperationKind === undefined ||
    storedOperationKind(receiptOperationKind) === claimOperationKind
  );
}
