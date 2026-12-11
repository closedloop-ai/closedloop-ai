import { errorMessage } from "../diagnostics/component-sync-diagnostics.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import type { AgentSessionSyncSource } from "./agent-session-sync-source.js";

const TAG = "agent-session-sync";

export async function adoptStrandedOutboxRows(
  source: AgentSessionSyncSource,
  sourceKey: string | null,
  options: {
    getSyncIdentity?: () => SignedInUserIdentity | null;
    getActiveEnvironmentKey?: () => string | null;
  }
): Promise<void> {
  const identity = options.getSyncIdentity?.() ?? null;
  if (
    !(sourceKey && identity && source.adoptOutboxRowsFromRetiredComputeTargets)
  ) {
    return;
  }
  try {
    const adoption = await source.adoptOutboxRowsFromRetiredComputeTargets(
      sourceKey,
      identity,
      options.getActiveEnvironmentKey?.() ?? null
    );
    if (adoption.adoptedIds.length > 0) {
      gatewayLog.info(
        TAG,
        `adopted ${adoption.adoptedIds.length} outbox row(s) owed to the cloud from ${adoption.retiredSourceKeys} retired compute target(s); they were unreachable under this device's source key`
      );
    }
    if (adoption.parkedRows > 0) {
      gatewayLog.info(
        TAG,
        `parked ${adoption.parkedRows} outbox row(s) owned by another account — they will sync when their own environment is active`
      );
    }
    if (adoption.declined > 0) {
      gatewayLog.warn(
        TAG,
        `left ${adoption.declined} stranded outbox row(s) unadopted — their sessions have no provable owner`
      );
    }
  } catch (error) {
    gatewayLog.warn(
      TAG,
      `failed to adopt stranded outbox rows: ${errorMessage(error)}`
    );
  }
}
