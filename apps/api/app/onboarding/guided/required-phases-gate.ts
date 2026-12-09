import { createFeatureFlagDecisionStore } from "@/lib/feature-flag-decision-store";
import type { FeatureFlagIdentity } from "@/lib/feature-flag-identity";
import { WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";
import { createMemoizedFeatureFlagGate } from "@/lib/memoized-feature-flag-gate";

export const GUIDED_REQUIRED_PHASES_DECISION_TTL_MS = 30_000;

const GUIDED_REQUIRED_PHASES_UNAVAILABLE_BACKOFF_MS = 5000;

const GUIDED_REQUIRED_PHASES_MAX_ENTRIES = 5000;

const GUIDED_REQUIRED_PHASES_SHARED_DECISION_TTL_MS = 900_000;

const guidedRequiredPhasesGate = createMemoizedFeatureFlagGate({
  flag: WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG,
  unavailableLogKey: `${WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_SERVER_FLAG.key}_flag_unavailable`,
  ttlMs: GUIDED_REQUIRED_PHASES_DECISION_TTL_MS,
  unavailableBackoffMs: GUIDED_REQUIRED_PHASES_UNAVAILABLE_BACKOFF_MS,
  maxEntries: GUIDED_REQUIRED_PHASES_MAX_ENTRIES,
  sharedDecisionStore: createFeatureFlagDecisionStore(),
  sharedDecisionTtlMs: GUIDED_REQUIRED_PHASES_SHARED_DECISION_TTL_MS,
});

export function resolveGuidedRequiredPhases(
  identity: FeatureFlagIdentity,
  now: number = Date.now()
): Promise<boolean> {
  return guidedRequiredPhasesGate.resolve(identity, now);
}
