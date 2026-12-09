import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";

type LocalDetailSessionTabs = Pick<
  AgentComponentDetail,
  | "sessionsTab"
  | "sessionsTabTruncated"
  | "branchesTab"
  | "branchesTabTruncated"
>;

export function localDetailSessionTabs(
  sessionsTab: AgentComponentDetail["sessionsTab"],
  requestedSessionIds: readonly string[]
): LocalDetailSessionTabs {
  return {
    sessionsTab,
    sessionsTabTruncated: sessionsTab.length < requestedSessionIds.length,
    branchesTab: [],
    branchesTabTruncated: false,
  };
}
