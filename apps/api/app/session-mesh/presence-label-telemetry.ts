import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

const droppedLabelEvent = createThrottledMonitoredEvent();

export const sessionMeshDroppedLabelThrottle = droppedLabelEvent.throttle;

export const SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT =
  "session_mesh_presence_label_dropped";

export function reportDroppedPresenceLabels(
  organizationId: string,
  agentIds: readonly string[]
): void {
  const [agentId] = agentIds;
  if (agentId === undefined) {
    return;
  }
  droppedLabelEvent.report(
    organizationId,
    {
      event: SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT,
      payload: { organizationId },
    },
    { agentId, agentCount: new Set(agentIds).size }
  );
}
