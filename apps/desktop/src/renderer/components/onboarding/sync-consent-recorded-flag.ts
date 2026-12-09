import { KnownFlag } from "@repo/api/src/types/onboarding-phase";
import { SyncObservabilityTier } from "../../../shared/contracts";
import {
  consentTierForOrg,
  hasAnsweredSyncConsent,
  hasRecordedSyncConsent,
  type SyncConsentRecord,
} from "../../../shared/sync-consent";

export function syncConsentRecordedFlag(
  record: SyncConsentRecord | null,
  organizationId: string | null
): KnownFlag {
  if (record === null) {
    return KnownFlag.Unknown;
  }
  if (hasRecordedSyncConsent(record, organizationId)) {
    return KnownFlag.Yes;
  }
  return KnownFlag.No;
}

export function electedCloudSync(
  record: SyncConsentRecord | null,
  organizationId: string | null
): boolean {
  if (record === null) {
    return false;
  }
  const tier = consentTierForOrg(record, organizationId);
  return tier !== null && tier !== SyncObservabilityTier.Local;
}

export function deviceSyncConsentRecordedFlag(
  record: SyncConsentRecord | null
): KnownFlag {
  if (record === null) {
    return KnownFlag.Unknown;
  }
  return hasAnsweredSyncConsent(record) ? KnownFlag.Yes : KnownFlag.No;
}
