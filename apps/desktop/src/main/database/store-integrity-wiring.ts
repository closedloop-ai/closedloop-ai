import type { StoreIntegrityDiagnostics } from "../telemetry/telemetry-protocol.js";
import {
  createStoreIntegrityProbe,
  type StoreIntegrityProbe,
} from "./database-integrity/store-integrity-probe.js";
import { foreignKeyIntegrityCheck } from "./foreign-key-integrity.js";
import { invocationSyncOutboxIntegrityCheck } from "./invocation-sync-outbox-integrity.js";
import { invocationTelemetryCheck } from "./invocation-telemetry-integrity.js";
import { sessionMetadataIntegrityCheck } from "./session-metadata-integrity.js";
import { storageExhaustionCheck } from "./storage-exhaustion-integrity.js";
import { closedloopExpectedIndexNames } from "./store-index-policy.js";
import { tokenParityCheck } from "./token-parity.js";

export type StoreIntegrityIngestProgress = {
  preparing: boolean;
  total: number;
  processed: number;
};

type StoreIntegrityWiringOptions = {
  agentDatabase: Parameters<typeof createStoreIntegrityProbe>[0] &
    Parameters<typeof tokenParityCheck>[0] &
    Parameters<typeof invocationTelemetryCheck>[0] &
    Parameters<typeof foreignKeyIntegrityCheck>[0] &
    Parameters<typeof invocationSyncOutboxIntegrityCheck>[0] &
    Parameters<typeof storageExhaustionCheck>[0] &
    Parameters<typeof sessionMetadataIntegrityCheck>[0];
  emit: (diagnostics: StoreIntegrityDiagnostics) => void;
  getIngestProgress: () => StoreIntegrityIngestProgress;
  initialDelayMs?: number;
  onTickSettled?: () => void;
  log: (message: string) => void;
};

export function createWiredStoreIntegrityProbe(
  options: StoreIntegrityWiringOptions
): StoreIntegrityProbe {
  return createStoreIntegrityProbe(options.agentDatabase, {
    emit: options.emit,
    ...(options.initialDelayMs === undefined
      ? {}
      : { initialDelayMs: options.initialDelayMs }),
    ...(options.onTickSettled === undefined
      ? {}
      : { onTickSettled: options.onTickSettled }),
    expectedIndexNames: closedloopExpectedIndexNames(),
    extraChecks: [
      tokenParityCheck(options.agentDatabase),
      invocationTelemetryCheck(options.agentDatabase),
      foreignKeyIntegrityCheck(options.agentDatabase),
      invocationSyncOutboxIntegrityCheck(options.agentDatabase),
      storageExhaustionCheck(options.agentDatabase),
      sessionMetadataIntegrityCheck(options.agentDatabase),
    ],
    isBootImportInProgress: () => {
      const progress = options.getIngestProgress();
      return (
        progress.preparing ||
        (progress.total > 0 && progress.processed < progress.total)
      );
    },
    log: options.log,
  });
}
