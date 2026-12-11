import { subscribeAttributionOwnersDerived } from "../parse-policy/attribution-owners-derived.js";
import { resolveSyncContractCapabilities } from "./agent-session-sync-capabilities.js";
import type { AgentSessionSyncService } from "./agent-session-sync-service.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";

export function rehydrateSessionCursorWhenOwnersDerive(
  service: Pick<AgentSessionSyncService, "resetSourceState" | "refresh">,
  options: AgentSessionSyncServiceOptions
): () => void {
  return subscribeAttributionOwnersDerived(() => {
    if (!resolveSyncContractCapabilities(options).tokenEventOwner) {
      return;
    }
    service.resetSourceState();
    service.refresh();
  });
}
