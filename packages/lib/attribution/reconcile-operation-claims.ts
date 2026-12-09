import {
  OperationEvidenceOutcome,
  parseOperationId,
} from "@repo/api/src/types/attribution-evidence";
import { RECEIPTED_OPERATION_KINDS } from "@repo/api/src/types/closedloop-operation-semantics";
import {
  type OperationClaim,
  OperationClaimSource,
  ToolResultState,
} from "@repo/api/src/types/operation-claims";
import { ClaimPrecedence, claimPrecedence } from "./receipt-claimants";
import {
  FINGERPRINT_WINDOW_MS,
  receiptKindMatchesClaim,
  receiptOutcome,
} from "./receipt-outcome";
import type { SessionCopyIdentity } from "./transcript-copies";

export type ReceiptCandidate = {
  id: string;
  operationKind: string;
  outcome: string;
  clientCallId: string | null;
  requestFingerprint: string | null;
  requestedAt: Date;
  committedAt: Date | null;
  targetArtifactId: string | null;
  createdArtifactId: string | null;
  versionNumber: number | null;
  changedFields: string[];
  contentDigestBefore: string | null;
  contentDigestAfter: string | null;
};

export type ReceiptHolder = {
  receiptId: string;
  evidenceId: string;
  agentSessionId: string;
  invokedAt: Date | null;
  sessionStartedAt: Date | null;
  byIdentity: boolean;
  sameSession: boolean;
  session: SessionCopyIdentity;
  canonical: boolean;
  otherOwner: boolean;
  tied: boolean;
};

export type ReconciledClaim = {
  claim: OperationClaim;
  rowKey: string;
  receipt?: ReceiptCandidate;
  outcome: OperationEvidenceOutcome;
  contestedReceiptId?: string;
  displaced?: ReceiptHolder & { outcome: OperationEvidenceOutcome };
};

type ReconcileInput = {
  claims: readonly OperationClaim[];
  receipts: readonly ReceiptCandidate[];
  heldElsewhere: ReadonlyMap<string, ReceiptHolder>;
  sessionStartedAt?: Date | null;
};

export function reconcileOperationClaims(
  input: ReconcileInput
): ReconciledClaim[] {
  const used = new Set<string>();
  const results: ReconciledClaim[] = [];
  for (const claim of input.claims) {
    if (claim.source === OperationClaimSource.Shell) {
      results.push(...reconcileShellClaim(claim, input, used));
    } else if (isReceiptedWrite(claim)) {
      results.push(reconcileWriteClaim(claim, input, used));
    } else {
      results.push({
        claim,
        rowKey: claim.claimKey,
        outcome: outcomeFromResult(claim),
      });
    }
  }
  return results;
}

export function claimedReceiptIds(claim: OperationClaim): string[] {
  return (claim.operationIds ?? []).flatMap(
    (operationId) => parseOperationId(operationId) ?? []
  );
}

function isReceiptedWrite(claim: OperationClaim): boolean {
  return (
    claim.source === OperationClaimSource.ClosedloopMcp &&
    claim.operationKind !== undefined &&
    RECEIPTED_OPERATION_KINDS.has(claim.operationKind)
  );
}

function reconcileWriteClaim(
  claim: OperationClaim,
  input: ReconcileInput,
  used: Set<string>
): ReconciledClaim {
  const free = input.receipts.filter(
    (receipt) =>
      !used.has(receipt.id) &&
      receiptKindMatchesClaim(receipt.operationKind, claim.operationKind)
  );
  const candidates = candidatesFor(claim, free);
  if (candidates.length > 1) {
    return {
      claim,
      rowKey: claim.claimKey,
      outcome: OperationEvidenceOutcome.Ambiguous,
    };
  }
  const [receipt] = candidates;
  if (!receipt) {
    return {
      claim,
      rowKey: claim.claimKey,
      outcome: OperationEvidenceOutcome.AwaitingReceipt,
    };
  }
  return bind(claim, claim.claimKey, receipt, input, used);
}

function candidatesFor(
  claim: OperationClaim,
  free: readonly ReceiptCandidate[]
): ReceiptCandidate[] {
  if (!claim.ambiguous && claim.providerCallId) {
    const byCallId = free.filter(
      (receipt) => receipt.clientCallId === claim.providerCallId
    );
    if (byCallId.length > 0) {
      return byCallId;
    }
  }
  const ids = new Set(claimedReceiptIds(claim));
  const byOperationId = free.filter((receipt) => ids.has(receipt.id));
  if (byOperationId.length > 0) {
    return byOperationId;
  }
  return byFingerprint(claim, free);
}

function byFingerprint(
  claim: OperationClaim,
  free: readonly ReceiptCandidate[]
): ReceiptCandidate[] {
  const window = callWindow(claim, FINGERPRINT_WINDOW_MS);
  if (!(claim.requestFingerprint && window)) {
    return [];
  }
  return free.filter(
    (receipt) =>
      receipt.requestFingerprint === claim.requestFingerprint &&
      inWindow(receipt.requestedAt, window)
  );
}

function reconcileShellClaim(
  claim: OperationClaim,
  input: ReconcileInput,
  used: Set<string>
): ReconciledClaim[] {
  const window = callWindow(claim, 0);
  const ids = new Set(claimedReceiptIds(claim));
  const bound = window
    ? input.receipts.filter(
        (receipt) =>
          ids.has(receipt.id) &&
          !used.has(receipt.id) &&
          receiptKindMatchesClaim(receipt.operationKind, claim.operationKind) &&
          inWindow(receipt.requestedAt, window)
      )
    : [];
  if (bound.length === 0) {
    return [
      {
        claim,
        rowKey: claim.claimKey,
        outcome: OperationEvidenceOutcome.AwaitingReceipt,
      },
    ];
  }
  return bound.map((receipt) =>
    bind(claim, `${claim.claimKey}#${receipt.id}`, receipt, input, used)
  );
}

function bind(
  claim: OperationClaim,
  rowKey: string,
  receipt: ReceiptCandidate,
  input: ReconcileInput,
  used: Set<string>
): ReconciledClaim {
  const holder = input.heldElsewhere.get(receipt.id);
  if (holder?.otherOwner) {
    used.add(receipt.id);
    return {
      claim,
      rowKey,
      receipt,
      outcome: receiptOutcome(receipt.outcome),
      displaced: {
        ...holder,
        outcome: OperationEvidenceOutcome.AwaitingReceipt,
      },
    };
  }
  if (holder?.tied) {
    used.add(receipt.id);
    return {
      claim,
      rowKey,
      outcome: OperationEvidenceOutcome.Ambiguous,
      contestedReceiptId: receipt.id,
    };
  }
  if (holder?.sameSession) {
    return bindCopy(claim, rowKey, receipt, holder, used);
  }
  const precedence = holder
    ? forkPrecedence(claim, receipt, holder, input.sessionStartedAt ?? null)
    : ClaimPrecedence.First;
  if (holder && precedence === ClaimPrecedence.Tied) {
    used.add(receipt.id);
    return {
      claim,
      rowKey,
      outcome: OperationEvidenceOutcome.Ambiguous,
      contestedReceiptId: receipt.id,
      displaced: { ...holder, outcome: OperationEvidenceOutcome.Ambiguous },
    };
  }
  if (precedence === ClaimPrecedence.Second) {
    return {
      claim,
      rowKey,
      outcome: OperationEvidenceOutcome.DuplicateInLineage,
    };
  }
  used.add(receipt.id);
  return {
    claim,
    rowKey,
    receipt,
    outcome: receiptOutcome(receipt.outcome),
    ...(holder
      ? {
          displaced: {
            ...holder,
            outcome: OperationEvidenceOutcome.DuplicateInLineage,
          },
        }
      : {}),
  };
}

function bindCopy(
  claim: OperationClaim,
  rowKey: string,
  receipt: ReceiptCandidate,
  holder: ReceiptHolder,
  used: Set<string>
): ReconciledClaim {
  if (holder.canonical) {
    return {
      claim,
      rowKey,
      outcome: OperationEvidenceOutcome.DuplicateInLineage,
    };
  }
  used.add(receipt.id);
  return {
    claim,
    rowKey,
    receipt,
    outcome: receiptOutcome(receipt.outcome),
    displaced: {
      ...holder,
      outcome: OperationEvidenceOutcome.DuplicateInLineage,
    },
  };
}

function outcomeFromResult(claim: OperationClaim): OperationEvidenceOutcome {
  switch (claim.resultState) {
    case ToolResultState.Error:
      return OperationEvidenceOutcome.Errored;
    case ToolResultState.Missing:
      return OperationEvidenceOutcome.MissingResult;
    case ToolResultState.SourceTruncated:
      return OperationEvidenceOutcome.Truncated;
    default:
      return OperationEvidenceOutcome.Committed;
  }
}

type Window = { from: number; to: number };

function callWindow(claim: OperationClaim, slackMs: number): Window | null {
  const from = parseTime(claim.invokedAt);
  const to = parseTime(claim.resultAt ?? claim.invokedAt);
  return from === null || to === null ? null : { from, to: to + slackMs };
}

function inWindow(at: Date, window: Window): boolean {
  const time = at.getTime();
  return time >= window.from && time <= window.to;
}

function parseTime(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function forkPrecedence(
  claim: OperationClaim,
  receipt: ReceiptCandidate,
  holder: ReceiptHolder,
  sessionStartedAt: Date | null
): ClaimPrecedence {
  if (!(holder.byIdentity && matchesByIdentity(claim, receipt))) {
    return ClaimPrecedence.Tied;
  }
  const invokedAt = parseTime(claim.invokedAt);
  return claimPrecedence(
    {
      invokedAt: invokedAt === null ? null : new Date(invokedAt),
      sessionStartedAt,
    },
    holder
  );
}

export function matchesByIdentity(
  claim: OperationClaim,
  receipt: { id: string; clientCallId: string | null }
): boolean {
  return (
    (!claim.ambiguous &&
      claim.providerCallId !== undefined &&
      claim.providerCallId === receipt.clientCallId) ||
    claimedReceiptIds(claim).includes(receipt.id)
  );
}
