import type { SyncObservabilityTier } from "./contracts.js";

export type SyncConsentRecord = {
  tier: SyncObservabilityTier | null;
  organizationId: string | null;
  bound: boolean;
};

export function hasRecordedSyncConsent(
  record: SyncConsentRecord,
  organizationId: string | null
): boolean {
  if (!hasAnsweredSyncConsent(record)) {
    return false;
  }
  if (!record.bound) {
    return true;
  }
  return record.organizationId === organizationId;
}

export function consentTierForOrg(
  record: SyncConsentRecord,
  organizationId: string | null
): SyncObservabilityTier | null {
  return hasRecordedSyncConsent(record, organizationId) ? record.tier : null;
}

export function hasAnsweredSyncConsent(record: SyncConsentRecord): boolean {
  return record.tier !== null;
}
