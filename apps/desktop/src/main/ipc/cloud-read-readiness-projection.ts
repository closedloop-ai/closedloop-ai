import { cloudReadLaneNotApplicableReason } from "../../shared/cloud-read-lane-applicability.js";
import type { CloudReadReadinessSnapshot } from "../../shared/cloud-read-readiness-contract.js";
import { projectCloudReadReadiness } from "../../shared/cloud-read-readiness-contract.js";
import type { SyncBurndownSnapshot } from "../../shared/sync-burndown-contract.js";

export type CloudReadReadinessProjectionDeps = {
  isImportComplete: () => boolean;
  getLatestSnapshot: () => SyncBurndownSnapshot | null;
  getTranscriptSyncEnabled: () => boolean;
};

export function createCloudReadReadinessProjector(
  deps: CloudReadReadinessProjectionDeps
): () => CloudReadReadinessSnapshot {
  return () =>
    projectCloudReadReadiness({
      importComplete: deps.isImportComplete(),
      snapshot: deps.getLatestSnapshot(),
      notApplicableReason: (lane) =>
        cloudReadLaneNotApplicableReason(lane, {
          transcriptSyncEnabled: deps.getTranscriptSyncEnabled(),
        }),
    });
}

export type CloudReadReadinessProjectionSources = {
  rendererGates: { isInitialCollectorImportComplete: () => boolean };
  syncBurndownReporter: {
    getLatestSnapshot: () => SyncBurndownSnapshot | null;
  };
  settingsStore: { getTranscriptSyncEnabled: () => boolean };
};

export function buildCloudReadReadinessProjectorDeps(
  sources: CloudReadReadinessProjectionSources
): CloudReadReadinessProjectionDeps {
  return {
    isImportComplete: () =>
      sources.rendererGates.isInitialCollectorImportComplete(),
    getLatestSnapshot: () => sources.syncBurndownReporter.getLatestSnapshot(),
    getTranscriptSyncEnabled: () =>
      sources.settingsStore.getTranscriptSyncEnabled(),
  };
}
