import { MAX_SYNCED_OPERATION_CLAIMS } from "@repo/api/src/types/attribution-evidence";
import { RECEIPTED_OPERATION_KINDS } from "@repo/api/src/types/closedloop-operation-semantics";
import {
  OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";

const UTF8 = new TextEncoder();

export function operationClaimPages(
  claims: readonly OperationClaim[],
  maxClaimBytes: number = OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
  includeOversized = false
): OperationClaim[][] {
  let remaining = claims
    .map((claim, index) => ({
      claim,
      index,
      rank: claimPriority(claim),
      bytes: UTF8.encode(JSON.stringify(claim)).length,
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index);
  const pages: OperationClaim[][] = [];
  while (remaining.length > 0) {
    const page: typeof remaining = [];
    const rest: typeof remaining = [];
    let bytes = 2;
    for (const entry of remaining) {
      const size = entry.bytes + (page.length > 0 ? 1 : 0);
      if (
        (page.length < MAX_SYNCED_OPERATION_CLAIMS &&
          bytes + size <= maxClaimBytes) ||
        (includeOversized && page.length === 0 && size + 2 > maxClaimBytes)
      ) {
        bytes += size;
        page.push(entry);
      } else {
        rest.push(entry);
      }
    }
    if (page.length === 0) {
      break;
    }
    pages.push(
      page
        .sort((left, right) => left.index - right.index)
        .map((entry) => entry.claim)
    );
    remaining = rest;
  }
  return pages;
}

function claimPriority(claim: OperationClaim): number {
  if (claim.source === OperationClaimSource.Reference) {
    return 2;
  }
  return claim.source === OperationClaimSource.Shell ||
    claim.source === OperationClaimSource.ImplementationJoin ||
    (claim.operationKind !== undefined &&
      RECEIPTED_OPERATION_KINDS.has(claim.operationKind))
    ? 0
    : 1;
}
