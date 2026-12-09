import { gatewayLog } from "../logging/gateway-logger.js";
import {
  type AgentSessionSyncCapabilities,
  sendsOperationEvidencePages,
} from "./agent-session-sync-capabilities.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";

export function operationEvidenceReplayTransition() {
  let reconciled: string | undefined;
  return async (
    source: AgentSessionSyncSource,
    sourceKey: string | null,
    options: AgentSessionSyncServiceOptions,
    capabilities: AgentSessionSyncCapabilities
  ): Promise<void> => {
    const identity = options.getSyncIdentity?.();
    const paging = sendsOperationEvidencePages(capabilities);
    if (!(sourceKey && identity && source.reconcileOperationEvidenceReplay)) {
      reconciled = undefined;
      return;
    }
    const transition = JSON.stringify([
      sourceKey,
      identity.organizationId,
      identity.userId,
      paging,
      capabilities.operationEvidenceUnboundedPaging === true,
    ]);
    if (transition !== reconciled) {
      try {
        await source.reconcileOperationEvidenceReplay(
          sourceKey,
          identity,
          paging,
          capabilities.operationEvidenceUnboundedPaging === true
        );
        reconciled = transition;
      } catch (error) {
        if (!paging) {
          throw error;
        }
        gatewayLog.warn(
          "agent-session-sync",
          "Retained operation evidence replay could not be queued and will retry"
        );
      }
    }
  };
}
