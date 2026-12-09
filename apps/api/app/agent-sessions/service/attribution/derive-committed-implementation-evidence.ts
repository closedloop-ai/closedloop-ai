import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { emitBranchDetailsChanged } from "@/app/branches/branch-detail-signal";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { readSessionBranchIds } from "../session-branch-detail-signal";
import { deriveImplementationEvidence } from "./derive-implementation-evidence";

export const IMPLEMENTATION_EVIDENCE_DERIVE_FAILED_EVENT =
  "implementation_evidence_derive_failed" as const;

export async function deriveCommittedImplementationEvidence(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<readonly string[]> {
  const scope = [...new Set(sessionIds)];
  if (scope.length === 0) {
    return [];
  }
  if (!(await isAttributionEvidenceEnabledForOrganization(organizationId))) {
    return scope;
  }
  const unsettled: string[] = [];
  for (const sessionId of scope) {
    let branchIds: string[] = [];
    try {
      branchIds = await withDb((db) =>
        readSessionBranchIds(db, organizationId, sessionId)
      );
      await withDb.tx(async (tx) => {
        await deriveImplementationEvidence(tx, {
          organizationId,
          sessionIds: [sessionId],
        });
        await emitBranchDetailsChanged(tx, organizationId, branchIds);
      });
    } catch (error) {
      unsettled.push(sessionId);
      log.warn(IMPLEMENTATION_EVIDENCE_DERIVE_FAILED_EVENT, {
        level: "warn",
        status: "warn",
        organizationId,
        agentSessionId: sessionId,
        branchIds,
        error: parseError(error),
      });
    }
  }
  return unsettled;
}
