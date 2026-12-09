import { gatewayLog } from "../logging/gateway-logger.js";
import type { TranscriptSyncService } from "./transcript-sync-service.js";

export function kickTranscriptSweepAfterTierChange(
  service: TranscriptSyncService | null
): void {
  if (!service) {
    return;
  }
  service.noteLaneRecoverySignal();
  service.sweepOnce().catch((error: unknown) => {
    gatewayLog.warn(
      "transcript-sync",
      `sweep after tier change failed: ${String(error)}`
    );
  });
}
