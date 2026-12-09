import type {
  SyncedAgentSessionAgent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";

export function event(
  overrides: Partial<SyncedAgentSessionEvent> &
    Pick<SyncedAgentSessionEvent, "externalEventId" | "eventType" | "createdAt">
): SyncedAgentSessionEvent {
  return { ...overrides };
}

export function agent(
  overrides: Partial<SyncedAgentSessionAgent> &
    Pick<
      SyncedAgentSessionAgent,
      "externalAgentId" | "name" | "type" | "status"
    >
): SyncedAgentSessionAgent {
  return { ...overrides };
}
