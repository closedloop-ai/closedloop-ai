import { withSessionAllocationInvalidation } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import { branchService } from "@/app/branches/branch-service";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { readAttributionEvidenceForRequest } from "@/lib/attribution-evidence-policy-feature";

export function upsertBranchArtifactWithAttribution(
  ...args: Parameters<typeof branchService.upsertBranchArtifact>
): ReturnType<typeof branchService.upsertBranchArtifact> {
  return runWithAttributionEvidenceGate(() =>
    withSessionAllocationInvalidation(async () => {
      await readAttributionEvidenceForRequest(args[0].organizationId);
      return await branchService.upsertBranchArtifact(...args);
    })
  );
}
