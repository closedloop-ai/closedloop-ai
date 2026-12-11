import type { AgentSessionLastSyncTarget } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import type { AgentSessionUsageQuery } from "../validators";
import type { LastSyncTargetRecord } from "./records";

export function toViewerScope(
  filters?: Pick<AgentSessionUsageQuery, "viewerScope" | "teamId">
): AgentSessionViewerScope {
  if (
    filters?.viewerScope === AgentSessionViewerScope.Team ||
    filters?.teamId
  ) {
    return AgentSessionViewerScope.Team;
  }
  if (filters?.viewerScope === AgentSessionViewerScope.Self) {
    return AgentSessionViewerScope.Self;
  }
  return AgentSessionViewerScope.Organization;
}

export function toLastSyncTarget(
  record: LastSyncTargetRecord
): AgentSessionLastSyncTarget {
  return {
    computeTargetId: record.id,
    machineName: record.machineName,
    isOnline: record.isOnline,
    lastSeenAt: record.lastSeenAt,
    lastAgentSessionSyncAt: record.lastAgentSessionSyncAt,
    lastAgentSessionSyncAttemptAt: record.lastAgentSessionSyncAttemptAt,
    owner: record.user,
  };
}
