import {
  AGENT_SESSION_MONITORED_ACTIVITY_PAYLOAD_REVISION,
  AGENT_SESSION_SYNC_SOURCE_KIND,
  buildAgentSessionSyncSourceKey,
  splitAgentSessionSyncSourceKey,
} from "./agent-session-sync-source.js";

export function buildLaneRunSourceKey(sourceKey: string): string {
  const split = splitAgentSessionSyncSourceKey(sourceKey);
  return split?.lanePrefix === MONITORED_ACTIVITY_SESSION_LANE_PREFIX
    ? buildAgentSessionSyncSourceKey(split.computeTargetId)
    : sourceKey;
}

const MONITORED_ACTIVITY_SESSION_LANE_PREFIX = `${AGENT_SESSION_SYNC_SOURCE_KIND}:${AGENT_SESSION_MONITORED_ACTIVITY_PAYLOAD_REVISION}`;
