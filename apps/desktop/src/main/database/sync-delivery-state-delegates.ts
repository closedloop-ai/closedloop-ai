import { createAgentSessionOutboxDelegates } from "./agent-session-outbox-delegates.js";
import { createClaudeCodeTelemetrySyncDelegates } from "./claude-code-telemetry-sync-store.js";
import { createInvocationSyncSourceDelegates } from "./invocation-sync-source-delegates.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { createSyncCursorStateDelegates } from "./sync-cursor-state-delegates.js";

export function createSyncDeliveryStateDelegates(
  prisma: DesktopPrisma,
  log: (message: string) => void
) {
  return {
    ...createSyncCursorStateDelegates(prisma),
    ...createAgentSessionOutboxDelegates(prisma),
    ...createInvocationSyncSourceDelegates(prisma, log),
    ...createClaudeCodeTelemetrySyncDelegates(prisma),
  };
}
