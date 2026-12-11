import { isUnrecoverableDbHostExitError } from "../../shared/db-host-exit-error.js";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  SyncCapabilityDowngrade,
  type SyncPreSendDeferral,
} from "./agent-session-sync-capabilities.js";

export function logSyncTickFailure(tag: string, error: unknown): boolean {
  if (isDbHostShutdownError(error)) {
    gatewayLog.debug(
      tag,
      "sync abandoned: db-host shutting down (retries on next launch)"
    );
    return false;
  }
  if (isUnrecoverableDbHostExitError(error)) {
    gatewayLog.debug(
      tag,
      "sync abandoned: db-host is unavailable and will not restart (retries on next launch)"
    );
    return false;
  }
  gatewayLog.warn(tag, `sync failed: ${errorMessage(error)}`);
  return true;
}

export function logCompressionDowngradeDeferral(
  tag: string,
  sessionCount: number
): void {
  gatewayLog.info(
    tag,
    `deferring ${sessionCount} gzip-sized session(s) after sync compression capability downgrade mid-tick; ` +
      "re-preparing under identity encoding on the next tick"
  );
}

export function logActivityChunkingDowngradeDeferral(
  tag: string,
  sessionCount: number
): void {
  gatewayLog.info(
    tag,
    `deferring ${sessionCount} activity-chunked session(s) after sync activity-chunking capability downgrade mid-tick; ` +
      "re-preparing with the tiling whole in the base on the next tick"
  );
}

export function logPrRefChunkingDowngradeDeferral(
  tag: string,
  sessionCount: number
): void {
  gatewayLog.info(
    tag,
    `deferring ${sessionCount} PR-ref-chunked session(s) after sync PR-ref-chunking capability downgrade mid-tick; ` +
      "re-preparing with the PR refs whole in the base on the next tick"
  );
}

export function logSpanExtentDowngradeDeferral(
  tag: string,
  sessionCount: number
): void {
  gatewayLog.info(
    tag,
    `deferring ${sessionCount} session(s) after the sync span-extent capability was downgraded mid-tick; ` +
      "re-preparing once the connected server's extent support is known"
  );
}

function logSyncCapabilityDowngradeDeferral(
  tag: string,
  downgrade: SyncCapabilityDowngrade,
  sessionCount: number
): void {
  if (downgrade === SyncCapabilityDowngrade.Compression) {
    logCompressionDowngradeDeferral(tag, sessionCount);
    return;
  }
  if (downgrade === SyncCapabilityDowngrade.ActivityChunking) {
    logActivityChunkingDowngradeDeferral(tag, sessionCount);
    return;
  }
  if (downgrade === SyncCapabilityDowngrade.PrRefChunking) {
    logPrRefChunkingDowngradeDeferral(tag, sessionCount);
    return;
  }
  if (downgrade === SyncCapabilityDowngrade.SpanExtent) {
    logSpanExtentDowngradeDeferral(tag, sessionCount);
    return;
  }
  if (downgrade === SyncCapabilityDowngrade.TokenEventOwner) {
    gatewayLog.info(
      tag,
      `deferring ${sessionCount} session(s) after sync token-event-owner capability downgrade mid-tick; re-preparing without token-event owners on the next tick`
    );
  }
}

export function logSyncPreSendDeferral(
  tag: string,
  deferral: SyncPreSendDeferral,
  sessionCount: number
): void {
  if (deferral.kind === "capability") {
    logSyncCapabilityDowngradeDeferral(tag, deferral.capability, sessionCount);
    return;
  }
  gatewayLog.info(
    tag,
    `deferring ${sessionCount} session(s): the data-sync level changed from ${deferral.captured} to ${deferral.current} while this batch was being prepared; re-preparing under the current level on the next tick`
  );
}
