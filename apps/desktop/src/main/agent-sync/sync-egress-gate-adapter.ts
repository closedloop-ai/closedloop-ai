import {
  consentTierForOrg,
  type SyncConsentRecord,
} from "../../shared/sync-consent.js";
import type { TranscriptEgressGate } from "../../shared/transcript-sync-status-contract.js";
import {
  type SyncEgressGateInputs,
  sessionMetadataEgressAllowed,
  transcriptEgressAllowed,
  transcriptEgressGate,
} from "./sync-egress-gate.js";

export type SyncEgressGateAdapterDeps = {
  getConsentRecord: () => SyncConsentRecord;
  getSessionOrganizationId: () => string | null;
};

export type SyncEgressGateAdapter = {
  readInputs: () => SyncEgressGateInputs;
  sessionMetadataAllowed: () => boolean;
  transcriptAllowed: () => boolean;
  transcriptGate: () => TranscriptEgressGate;
};

export function createSyncEgressGateAdapter(
  deps: SyncEgressGateAdapterDeps
): SyncEgressGateAdapter {
  const readInputs = (): SyncEgressGateInputs => ({
    tier: consentTierForOrg(
      deps.getConsentRecord(),
      deps.getSessionOrganizationId()
    ),
  });
  return {
    readInputs,
    sessionMetadataAllowed: () => sessionMetadataEgressAllowed(readInputs()),
    transcriptAllowed: () => transcriptEgressAllowed(readInputs()),
    transcriptGate: () => transcriptEgressGate(readInputs()),
  };
}
