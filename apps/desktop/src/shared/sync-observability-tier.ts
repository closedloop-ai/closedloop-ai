import {
  type SyncObservabilityTier,
  syncTierAllowsTranscripts,
} from "./contracts.js";

export const SYNC_OBSERVABILITY_TIERS = [
  "full",
  "metadata",
  "local",
] as const satisfies readonly SyncObservabilityTier[];

export function normalizeSyncObservabilityTier(
  value: unknown
): SyncObservabilityTier {
  if (
    typeof value === "string" &&
    (SYNC_OBSERVABILITY_TIERS as readonly string[]).includes(value)
  ) {
    return value as SyncObservabilityTier;
  }
  throw new Error(
    `Invalid sync observability tier: expected one of ${SYNC_OBSERVABILITY_TIERS.join(", ")}`
  );
}

export function syncTierExcludesTranscripts(
  tier: SyncObservabilityTier | null
): boolean {
  return tier !== null && !syncTierAllowsTranscripts(tier);
}
