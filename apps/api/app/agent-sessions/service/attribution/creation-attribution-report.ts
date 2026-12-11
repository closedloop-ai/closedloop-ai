import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { withDb } from "@repo/database";
import { isFrozenTemplateType } from "@/app/documents/frozen-template";
import { listRelatedSessionsForArtifacts } from "../related-sessions";

const RECEIPT_PAGE_SIZE = 100;

export async function creationAttributionReport(organizationId: string) {
  const totals = {
    committedCreates: 0,
    verifiedSessionCreates: 0,
    missingRelatedSession: 0,
    visibleRelatedSession: 0,
    unmatchedReceipts: 0,
    unavailableTargets: 0,
  };
  let cursor: string | undefined;
  for (;;) {
    const receipts = await withDb((db) =>
      db.artifactOperationReceipt.findMany({
        where: {
          organizationId,
          operationKind: OperationKind.Create,
          source: OperationSource.Mcp,
          outcome: OperationReceiptOutcome.Committed,
          ...(cursor ? { id: { gt: cursor } } : {}),
        },
        select: { id: true, createdArtifactId: true },
        orderBy: { id: "asc" },
        take: RECEIPT_PAGE_SIZE,
      })
    );
    if (!receipts.length) {
      break;
    }
    const targetIds = receipts.flatMap((row) => row.createdArtifactId ?? []);
    const [targets, evidence] = await withDb((db) =>
      Promise.all([
        db.artifact.findMany({
          where: { organizationId, id: { in: targetIds } },
          select: { id: true, type: true, subtype: true },
        }),
        db.agentSessionOperationEvidence.findMany({
          where: {
            organizationId,
            receiptId: { in: receipts.map((row) => row.id) },
            operationKind: OperationKind.Create,
            relationshipKind: AttributionRelationshipKind.Creation,
            outcome: OperationEvidenceOutcome.Committed,
          },
          select: {
            receiptId: true,
            agentSessionId: true,
            targetArtifactId: true,
          },
        }),
      ])
    );
    const types = new Map(
      targets.map((row) => [
        row.id,
        row.type === ArtifactType.Document &&
          !isFrozenTemplateType(row.subtype),
      ])
    );
    const bindings = new Map(evidence.map((row) => [row.receiptId, row]));
    await countPage(organizationId, receipts, types, bindings, totals);
    cursor = receipts.at(-1)?.id;
  }
  return totals;
}

async function countPage(
  organizationId: string,
  receipts: readonly {
    id: string;
    createdArtifactId: string | null;
  }[],
  types: ReadonlyMap<string, boolean>,
  bindings: ReadonlyMap<
    string | null,
    { agentSessionId: string; targetArtifactId: string | null }
  >,
  totals: {
    committedCreates: number;
    verifiedSessionCreates: number;
    missingRelatedSession: number;
    visibleRelatedSession: number;
    unmatchedReceipts: number;
    unavailableTargets: number;
  }
): Promise<void> {
  const bySession = new Map<string, string[]>();
  for (const receipt of receipts) {
    const targetId = receipt.createdArtifactId;
    if (!(targetId && types.has(targetId))) {
      totals.unavailableTargets++;
      continue;
    }
    if (!types.get(targetId)) {
      continue;
    }
    totals.committedCreates++;
    const binding = bindings.get(receipt.id);
    if (!binding || binding.targetArtifactId !== targetId) {
      totals.unmatchedReceipts++;
      totals.missingRelatedSession++;
      continue;
    }
    totals.verifiedSessionCreates++;
    const ids = bySession.get(binding.agentSessionId) ?? [];
    ids.push(targetId);
    bySession.set(binding.agentSessionId, ids);
  }
  for (const [sessionId, ids] of bySession) {
    const displayed = await listRelatedSessionsForArtifacts(
      organizationId,
      ids,
      1,
      { sessionArtifactIds: [sessionId] }
    );
    for (const targetId of ids) {
      if ((displayed[targetId]?.total ?? 0) > 0) {
        totals.visibleRelatedSession++;
      } else {
        totals.missingRelatedSession++;
      }
    }
  }
}
