import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  memoizeAttributionEvidenceGate,
  settledAttributionEvidenceGate,
} from "@/lib/attribution-evidence-gate-scope";
import { currentFeatureFlagRequestScope } from "@/lib/feature-flags/feature-flag-request-scope";
import {
  evaluateServerFeatureFlagForOrganization,
  resolveUnmemoizedFeatureFlagValue,
} from "@/lib/feature-flags/server-feature-flag-evaluation";
import { ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { createMemoizedOrganizationFeatureFlagGate } from "@/lib/memoized-feature-flag-gate";

export const ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY =
  ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG.key;

export const ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY =
  "attribution_evidence_policy_flag_unavailable" as const;

export async function isAttributionEvidenceEnabledForOrganization(
  organizationId: string
): Promise<boolean> {
  return (
    (await evaluateAttributionEvidenceForOrganization(organizationId)) === true
  );
}

export function evaluateAttributionEvidenceForOrganization(
  organizationId: string
): Promise<boolean | null> {
  return memoizeAttributionEvidenceGate(organizationId, () =>
    evaluateForOrganization(organizationId)
  );
}

export function isAttributionEvidenceReadOnForOrganization(
  organizationId: string
): boolean {
  return settledAttributionEvidenceGate(organizationId) === true;
}

export function isAttributionEvidenceReadOffForOrganization(
  organizationId: string
): boolean {
  const settled = settledAttributionEvidenceGate(organizationId);
  return settled === false || settled === null;
}

export async function readAttributionEvidenceForRequest(
  organizationId: string
): Promise<void> {
  await evaluateAttributionEvidenceForOrganization(organizationId);
}

export const ATTRIBUTION_EVIDENCE_DECISION_TTL_MS = 30_000;

export const ATTRIBUTION_EVIDENCE_UNAVAILABLE_BACKOFF_MS = 5000;

const ATTRIBUTION_EVIDENCE_GATE_MAX_ENTRIES = 5000;

const organizationGate = createMemoizedOrganizationFeatureFlagGate({
  flag: ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG,
  unavailableLogKey: ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY,
  ttlMs: ATTRIBUTION_EVIDENCE_DECISION_TTL_MS,
  unavailableBackoffMs: ATTRIBUTION_EVIDENCE_UNAVAILABLE_BACKOFF_MS,
  maxEntries: ATTRIBUTION_EVIDENCE_GATE_MAX_ENTRIES,
  evaluate: evaluateOrganizationGroup,
});

export function clearAttributionEvidenceGateMemo(): void {
  organizationGate.clear();
}

async function evaluateForOrganization(
  organizationId: string
): Promise<boolean | null> {
  const callerDistinctId = currentFeatureFlagRequestScope()?.distinctId;
  const unmemoized = await resolveUnmemoizedFeatureFlagValue(
    ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG,
    callerDistinctId ? [callerDistinctId] : []
  );
  if (unmemoized !== undefined) {
    return unmemoized;
  }
  return await organizationGate.resolve(organizationId);
}

async function evaluateOrganizationGroup(
  organizationId: string
): Promise<boolean | null> {
  try {
    const organization = await withDb((db) =>
      db.organization.findUnique({
        where: { id: organizationId },
        select: { clerkId: true },
      })
    );
    if (!organization) {
      return false;
    }
    return await evaluateServerFeatureFlagForOrganization(
      ATTRIBUTION_EVIDENCE_POLICY_SERVER_FLAG,
      organization.clerkId
    );
  } catch (error) {
    log.warn(ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY, {
      level: "warn",
      status: "warn",
      featureFlagKey: ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
      organizationId,
      error: parseError(error),
    });
    return null;
  }
}
