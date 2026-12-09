import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { z } from "zod";
import type { SyncObservabilityTier } from "../../shared/contracts.js";
import { normalizeDataSyncLevel } from "../../shared/data-sync-level.js";
import type { SyncConsentRecord } from "../../shared/sync-consent.js";

export type SyncConsentApplyDeps = {
  getSyncObservabilityTier: () => SyncObservabilityTier | null;
  getSyncConsentOrganizationId: () => string | null;
  hasSyncConsentOrganizationBinding: () => boolean;
  clearSyncObservabilityTier: () => void;
  getSessionOrganizationId: () => string | null;
  setSyncConsentOrganizationId: (organizationId: string | null) => void;
  applyDataSyncLevel: (level: DataSyncLevel) => void;
  onSyncObservabilityTierChanged?: () => void;
};

export function readSyncConsentRecord(
  deps: SyncConsentApplyDeps
): SyncConsentRecord {
  return {
    tier: deps.getSyncObservabilityTier(),
    organizationId: deps.getSyncConsentOrganizationId(),
    bound: deps.hasSyncConsentOrganizationBinding(),
  };
}

export function applySyncConsent(
  deps: SyncConsentApplyDeps,
  rawPayload: unknown
): { level: DataSyncLevel; organizationId: string | null } {
  const payload = recordSyncConsentPayloadSchema.parse(rawPayload);
  const level = normalizeDataSyncLevel(payload.level);
  const organizationId = deps.getSessionOrganizationId();
  if (isRebindingToDifferentOrg(deps, organizationId)) {
    deps.clearSyncObservabilityTier();
  }
  deps.setSyncConsentOrganizationId(organizationId);
  deps.applyDataSyncLevel(level);
  deps.onSyncObservabilityTierChanged?.();
  return { level, organizationId };
}

function isRebindingToDifferentOrg(
  deps: SyncConsentApplyDeps,
  organizationId: string | null
): boolean {
  return (
    deps.hasSyncConsentOrganizationBinding() &&
    deps.getSyncConsentOrganizationId() !== organizationId
  );
}

const recordSyncConsentPayloadSchema = z.object({
  level: z.unknown().optional(),
  organizationId: z.string().nullish(),
});
