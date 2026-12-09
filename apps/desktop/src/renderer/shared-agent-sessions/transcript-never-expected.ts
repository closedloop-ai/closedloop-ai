import {
  consentTierForOrg,
  type SyncConsentRecord,
} from "../../shared/sync-consent";
import { syncTierExcludesTranscripts } from "../../shared/sync-observability-tier";

export type TranscriptNeverExpectedInput = {
  consentResolved: boolean;
  consentRecord: SyncConsentRecord | null;
  organizationId: string | null;
  deviceComputeTargetId: string | null;
  sessionComputeTargetId: string | null;
};

export function resolveTranscriptNeverExpected(
  input: TranscriptNeverExpectedInput
): boolean {
  if (!(input.consentResolved && input.consentRecord)) {
    return false;
  }
  if (
    input.deviceComputeTargetId === null ||
    input.sessionComputeTargetId === null ||
    input.deviceComputeTargetId !== input.sessionComputeTargetId
  ) {
    return false;
  }
  return syncTierExcludesTranscripts(
    consentTierForOrg(input.consentRecord, input.organizationId)
  );
}
