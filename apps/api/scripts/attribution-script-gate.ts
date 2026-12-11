import { isAttributionEvidenceEnabledForOrganization } from "../lib/attribution-evidence-policy-feature";

export async function assertAttributionEvidenceOnForOrganizations(
  organizationIds: readonly string[]
): Promise<void> {
  if (organizationIds.length === 0) {
    throw new Error(
      "--org <organization id> is required: attribution-evidence-policy is rolled out by organization"
    );
  }
  for (const organizationId of organizationIds) {
    if (!(await isAttributionEvidenceEnabledForOrganization(organizationId))) {
      throw new Error(
        `attribution-evidence-policy is off for organization ${organizationId}; turn its ring on first`
      );
    }
  }
}
