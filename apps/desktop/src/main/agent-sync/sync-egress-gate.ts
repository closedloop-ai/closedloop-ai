import {
  type SyncObservabilityTier,
  syncTierAllowsSessionMetadata,
} from "../../shared/contracts.js";
import { syncTierExcludesTranscripts } from "../../shared/sync-observability-tier.js";
import { TranscriptEgressGate } from "../../shared/transcript-sync-status-contract.js";

export type SyncEgressGateInputs = {
  tier: SyncObservabilityTier | null;
};

export function sessionMetadataEgressAllowed(
  inputs: SyncEgressGateInputs
): boolean {
  return inputs.tier !== null && syncTierAllowsSessionMetadata(inputs.tier);
}

export function transcriptEgressAllowed(inputs: SyncEgressGateInputs): boolean {
  return transcriptEgressGate(inputs) === TranscriptEgressGate.Allowed;
}

export function transcriptEgressGate(
  inputs: SyncEgressGateInputs
): TranscriptEgressGate {
  if (inputs.tier === null || syncTierExcludesTranscripts(inputs.tier)) {
    return TranscriptEgressGate.Denied;
  }
  return TranscriptEgressGate.Allowed;
}
