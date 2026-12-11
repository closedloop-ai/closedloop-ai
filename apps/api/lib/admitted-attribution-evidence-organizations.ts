import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { mapWithDbConcurrency } from "@/lib/db-fanout";

export async function admittedAttributionEvidenceOrganizationIds(
  organizationIds: readonly string[]
): Promise<string[]> {
  const unique = [...new Set(organizationIds)].sort();
  const decisions = await mapWithDbConcurrency(
    unique,
    async (organizationId) => ({
      enabled:
        await isAttributionEvidenceEnabledForOrganization(organizationId),
      organizationId,
    })
  );
  return decisions
    .filter((decision) => decision.enabled)
    .map((decision) => decision.organizationId);
}
