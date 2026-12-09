import { withDb } from "@repo/database";
import { branchHasCloudEligibility } from "./branch-stored-gate-sql";

export async function finalizeCloudBranchProductResponse<Response>(
  organizationId: string,
  branchId: string,
  response: Response | null
): Promise<Response | null> {
  if (response === null) {
    return null;
  }
  const remainsEligible = await withDb((db) =>
    branchHasCloudEligibility(db, organizationId, branchId)
  );
  return remainsEligible ? response : null;
}
