import type { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { logicalSessionCopies } from "@/app/agent-sessions/service/attribution/session-allocation-copies";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION } from "./document-cost-allocation";
import {
  type CopyShare,
  foldLogicalSessionShare,
} from "./document-cost-coverage";
import { documentCostService } from "./document-cost-service";

export async function readDocumentSessionCosts(
  organizationId: string,
  documentId: string,
  rowIds: readonly string[]
): Promise<DocumentSessionCosts | null> {
  if (!(await isAttributionEvidenceEnabledForOrganization(organizationId))) {
    return null;
  }
  const shares = await documentCostService.readSessionShares(
    organizationId,
    documentId
  );
  if (shares === null) {
    return {
      attributionContractVersion: DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
      attributedCostUsd: null,
      shareByRow: new Map(rowIds.map((rowId) => [rowId, null])),
    };
  }
  const copies = await logicalSessionCopies(organizationId, rowIds);
  return {
    attributionContractVersion: DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION,
    attributedCostUsd: shares.totalUsd ?? null,
    shareByRow: new Map(
      rowIds.map((rowId) => [
        rowId,
        rowShare(copies.get(rowId) ?? [rowId], shares.shareByRecord),
      ])
    ),
  };
}

export type DocumentSessionCosts = {
  attributionContractVersion: typeof ATTRIBUTION_CONTRACT_VERSION;
  attributedCostUsd: number | null;
  shareByRow: Map<string, number | null>;
};

function rowShare(
  copies: readonly string[],
  shareByRecord: ReadonlyMap<string, CopyShare>
): number | null {
  const writing = copies.filter((copy) => shareByRecord.has(copy));
  if (writing.length === 0) {
    return 0;
  }
  return (
    foldLogicalSessionShare(writing.map((copy) => shareByRecord.get(copy))) ??
    null
  );
}
