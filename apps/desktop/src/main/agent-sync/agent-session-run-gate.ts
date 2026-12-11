import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";

export function sessionLaneMayRun(input: {
  options: Pick<
    AgentSessionSyncServiceOptions,
    "isHttpReady" | "isCloudSyncTierAllowed"
  >;
  firstAckReceived: boolean;
  featureDisabledForSession: boolean;
}): boolean {
  const httpAccepting = input.options.isHttpReady() || input.firstAckReceived;
  const tierAllowsSync = input.options.isCloudSyncTierAllowed?.() ?? true;
  return tierAllowsSync && httpAccepting && !input.featureDisabledForSession;
}
